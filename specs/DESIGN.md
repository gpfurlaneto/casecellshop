# Design — CaseCellShop (Parte 1.B)

Decisões tomadas antes da implementação. O objetivo é entregar o mínimo que atende ao checklist da Parte 1.B, coerente com as respostas da Parte 1.A, pequeno e fácil de rodar.

## Escopo

- `GET /products`: catálogo com cache
- `POST /checkout`: cria o pedido e responde 202 com `orderId` e `status`
- `GET /orders/{orderId}/status`: acompanhamento do pedido
- Worker que simula o envio ao ERP, com retry e DLQ
- OpenAPI, logs estruturados, métricas e traces
- Testes de regra de negócio, cache e concorrência
- README com instruções, decisões, limitações, dashboard, alertas e runbook

## Stack

- Node.js 22 + TypeScript
- Fastify + TypeBox + `@fastify/swagger` (OpenAPI em `/docs`)
- Postgres 16 com `pg`, SQL puro (sem ORM)
- pino (logs), prom-client (métricas), OpenTelemetry com exporter de console (traces; spans criados no código, sem instrumentação automática)
- Vitest, rodando contra o Postgres do docker compose
- docker compose com **um único serviço** (Postgres). API e worker rodam localmente com `npm run dev`.

## Decisões

### 1. Dados no Postgres
**Escolha:** Postgres via docker compose.
**Alternativa descartada:** tudo em memória.
**Por quê:** com estoque em memória, o Node executa a checagem e a baixa sem interrupção (uma única thread), e o teste de concorrência passaria por construção, sem provar nada. Com o Postgres, o teste exercita a concorrência real que existiria em produção.

### 2. Cache em memória
**Escolha:** Map em memória com TTL (30 s), chave única para a lista de produtos.
**Alternativa descartada:** Redis.
**Por quê:** mantém o projeto com um único container. As ideias de cache (TTL, invalidação, anti-stampede) são as mesmas.
- **Anti-stampede:** se vários requests encontram o cache vazio ao mesmo tempo, só o primeiro vai ao banco. Os demais aguardam a mesma Promise (single-flight).
- **Invalidação:** após o `COMMIT` de um checkout aceito, o cache é apagado.
- **Dado obsoleto:** o estoque exibido no catálogo pode estar até 30 s desatualizado. Isso é aceitável porque o checkout é a fonte da verdade.
- **Limitação:** com várias instâncias da API, cada uma teria o seu cache e a invalidação não chegaria às outras. Em produção, seria Redis (descrito na Parte 1.A).

### 3. Estoque com atomic update
**Escolha:**
```sql
UPDATE stock SET available = available - $qty
WHERE product_id = $id AND available >= $qty
RETURNING available
```
Se nenhuma linha for retornada, não há estoque: `ROLLBACK` e 409.
**Alternativas descartadas:** `SELECT` seguido de `UPDATE` (condição de corrida), `SELECT ... FOR UPDATE` (desnecessário aqui), lock distribuído (exige infraestrutura extra) e reserva de estoque com prazo. A reserva só faz sentido quando há uma espera entre separar a unidade e confirmar a compra, como o tempo de pagamento. Como o pagamento está fora do escopo (decisão 6) e o pedido já nasce `PAGO`, não há o que reservar: a baixa é definitiva. Em produção, com pagamento, a estratégia passaria a ser a de reservas (ver decisão 6).
**Por quê:** checagem e baixa acontecem numa única instrução, sem janela para corrida. Itens de um mesmo pedido são atualizados em ordem crescente de `productId`, para evitar deadlock.

### 4. Idempotência com `Idempotency-Key` e hash do body
**Escolha:** header `Idempotency-Key` obrigatório, salvo numa coluna `UNIQUE` de `orders`, junto com o SHA-256 do body (`request_hash`).
- mesma chave e mesmo body → 202 com o **mesmo** pedido (retry e duplo clique);
- mesma chave e body diferente → 422 `IDEMPOTENCY_KEY_REUSED`;
- requests simultâneos com a mesma chave: `INSERT ... ON CONFLICT (idempotency_key) DO NOTHING` garante um único pedido.
**Limitação:** não protege contra o mesmo pedido enviado com uma chave nova (por exemplo, refresh da página que gera outra chave).

### 5. Outbox no Postgres, sem broker
**Escolha:** o checkout grava o pedido e uma linha na tabela `outbox` **na mesma transação**. O worker lê a `outbox` periodicamente e chama o ERP fake.
**Alternativas descartadas:** fila em memória (o pedido se perde se o processo cair entre gravar e enfileirar) e RabbitMQ (infraestrutura extra).
**Por quê:** ou o pedido e o evento são gravados juntos, ou nenhum dos dois é. Isso evita pedido sem evento ("pedido fantasma") e evento sem pedido ("mensagem fantasma"). É o mesmo padrão descrito na Parte 1.A, mas com a própria tabela fazendo o papel de fila.
- O worker usa `SELECT ... FOR UPDATE SKIP LOCKED`, para que duas execuções nunca peguem a mesma linha.
- Status da linha na `outbox`: `PENDENTE → PROCESSADO`, ou `DLQ` após esgotar as tentativas.

### 6. Pagamento fora do escopo
**Escolha:** o pedido é criado direto como `PAGO`.
**Por quê:** simplifica o fluxo. No README: *"Pagamento fora do escopo: o pedido é criado como PAGO, simulando que o webhook do gateway já confirmou. Em produção, o pedido nasceria AGUARDANDO_PAGAMENTO e o webhook faria a transição para PAGO, gravando a outbox na mesma transação."*

**Com pagamento real (produção), o controle de estoque passaria a usar reservas:**
1. No checkout, o mesmo atomic update separa a unidade e grava uma **reserva com prazo** (por exemplo, 15 min). O pedido nasce `AGUARDANDO_PAGAMENTO`.
2. Webhook de pagamento **aprovado**: o pedido vai para `PAGO` e a outbox é gravada na mesma transação. A reserva **continua** (deixa de ter prazo, porque o cliente já pagou), mas ainda não é baixa definitiva.
3. Webhook **recusado**, ou prazo vencido: o pedido vai para `CANCELADO` e a reserva é liberada (a unidade volta ao estoque).
4. Um job periódico libera as reservas vencidas, cobrindo o caso de o webhook nunca chegar.
5. **ERP faturou:** o pedido vai para `FATURADO` e a reserva vira **baixa definitiva**. Se o ERP **recusar** o pedido, ele é cancelado e a reserva é liberada (ver decisão 8).
6. As transições usam `UPDATE` condicional (`WHERE status = 'AGUARDANDO_PAGAMENTO'`), para que um webhook atrasado não confirme uma reserva já liberada e um webhook repetido não seja processado duas vezes.

**Status do pedido nesta entrega:** `PAGO → FATURADO`.

### 7. Retry e DLQ, sem cancelamento
**Escolha:** em caso de falha no ERP, o worker incrementa `attempts`, grava `last_error` e agenda a próxima tentativa (`next_attempt_at`, com delay fixo). Após 3 falhas, a linha da `outbox` vai para `DLQ` e o pedido **continua `PAGO`**.
**Por quê:** o pedido não se perde. Fica parado aguardando reprocessamento manual, o que gera um alerta e tem um runbook (seção 10).
**Onde fica o estado:** `attempts` e `last_error` são gravados na `outbox` e também em `orders`, na mesma transação, porque o pedido guarda o próprio estado (a outbox pode ser limpa). O `last_error` tem o formato `"<CODIGO>: <mensagem>"`, com `ERP_TIMEOUT` separado de `ERP_UNAVAILABLE`.
**Idempotência do worker:**
- `UPDATE orders SET status = 'FATURADO' ... WHERE id = $1 AND status = 'PAGO'`: processar o mesmo pedido duas vezes não altera nada na segunda vez;
- o ERP fake recebe `idempotencyKey = orderId` e devolve a mesma nota para a mesma chave.

### 8. API e worker no mesmo processo
**O que o worker faz:** envia os pedidos pagos ao ERP para faturamento (emissão da nota). A cada ciclo, busca na `outbox` os eventos `PENDENTE`, chama o ERP fake e, se der certo, muda o pedido para `FATURADO` e marca o evento como `PROCESSADO`. Se falhar, agenda nova tentativa; na terceira falha, marca como `DLQ` (decisão 7). Isso fica fora do checkout porque o ERP é lento e instável: o cliente recebe o 202 na hora e acompanha o pedido por `GET /orders/{id}/status`.

**Escolha:** o worker roda dentro do processo da API, num `setInterval`.
**Por quê:** um único `npm run dev`, sem broker e sem orquestrar vários processos.
**Limitação:** o worker mantém a transação aberta durante a chamada ao ERP (com timeout de 2 s). Aceitável aqui, mas não em produção.

**Em produção, o worker vira dois processos separados, com RabbitMQ entre eles (o desenho da Parte 1.A):**

```
Nesta entrega:  outbox (tabela) → worker ─────────────────────────────→ ERP
Em produção:    outbox (tabela) → relay → fila (RabbitMQ) → consumer → ERP
```

O relay só publica na fila e não fala com o ERP. O envio ao ERP é feito pelo consumer.
1. **Outbox relay** (o "worker da outbox" da Parte 1.A): lê a `outbox` com `FOR UPDATE SKIP LOCKED`, publica no RabbitMQ e só marca a linha como publicada depois da confirmação do broker (publisher confirm). Se a publicação falhar, a linha continua pendente e é tentada no próximo ciclo.
2. **Billing consumer** (o "worker do ERP" da Parte 1.A): consome a fila, chama o ERP **fora de qualquer transação** e atualiza o pedido com o `UPDATE` condicional. Confirma a mensagem (`ack`) só depois de gravar o resultado. A chamada ao ERP tem timeout, chave idempotente (`orderId`) e **circuit breaker**: se o ERP começar a falhar muito, o consumer para de chamá-lo por um tempo, em vez de sobrecarregá-lo ainda mais.
3. **Retry e DLQ no broker:** fila de retry com TTL e backoff; quando as tentativas acabam, a mensagem vai para uma DLQ, que dispara o alerta e permite reprocessar. Isso vale para falhas de instabilidade (timeout, ERP fora do ar). Se o ERP **recusar** o pedido (erro de negócio), não há retry: o pedido é cancelado, a unidade volta ao estoque e o cliente é avisado.
4. **Reconciliação:** um job periódico compara o status dos pedidos da loja com o ERP e corrige as diferenças. É a última rede de segurança, para o que escapar do retry e da DLQ.
5. **Deploy e escala independentes:** API, relay e consumer em deployments separados. O número de consumers escala pelo tamanho da fila, sem depender do tráfego HTTP. Uma lentidão no ERP não afeta a latência da API.
6. **Operação:** cada processo tem health check, `/metrics` próprio e shutdown gracioso (termina a mensagem em andamento antes de sair). O `traceparent` é gravado na outbox e vai nos headers da mensagem, para que relay e consumer continuem o trace de quem gravou a outbox. Em produção, quem grava a outbox é o webhook de pagamento, num trace separado do checkout e ligado a ele pelo `orderId`.

**O que não muda:** a tabela `outbox`, a idempotência pelo status do pedido e a chave idempotente enviada ao ERP. A troca é só de transporte: nesta entrega, a própria tabela faz o papel de fila; em produção, o RabbitMQ assume esse papel.

### 9. Observabilidade

**Logs (pino, JSON):** todo log tem `timestamp` (ISO 8601), `level` (texto: `info`, `warn`, `error`...) e `event`. Logs de request e do worker têm também `correlationId` e `traceId`; e `orderId` / `productId` quando existirem. Sem dados pessoais e sem o body inteiro.
- `correlationId`: vem do header `x-correlation-id` ou é gerado (UUID). É devolvido no header da resposta e salvo em `orders` e na `outbox`, para que o worker registre o mesmo valor.
- Cada request gera **um único** log `http.request` (método, rota, status, duração), no lugar dos logs automáticos do Fastify. O de `/metrics` sai em `debug`, para o scrape não poluir os logs.
- Logs de sistema (início, parada, erro de ciclo do worker) não pertencem a nenhum request e ficam **sem `correlationId`** (decidido na Fase 4).

**Métricas (prom-client, em `GET /metrics`):**

| Métrica | Tipo | O que mede |
|---|---|---|
| `http_request_duration_seconds{method,route,status_code}` | Histogram | Latência por rota (template; `unmatched` no 404) e status. Buckets padrão + 0,3 s (SLO da vitrine). Sem `/metrics` e `/docs` |
| `products_cache_total{result=hit\|miss\|stale}` | Counter | Acertos, falhas e fallback stale do cache |
| `checkout_total{result=accepted\|replayed\|out_of_stock\|product_not_found\|idempotency_key_reused\|invalid\|error}` | Counter | Resultado de cada checkout (`invalid` = 400, `error` = 5xx) |
| `outbox_events{status=PENDENTE\|DLQ}` | Gauge | Eventos aguardando processamento (inclui retries agendados) e eventos na DLQ |
| `outbox_oldest_pending_age_seconds` | Gauge | Idade do evento `PENDENTE` mais antigo (0 se não houver) |
| `worker_processed_total{result=invoiced\|retried\|dlq\|skipped}` | Counter | O que o worker fez com cada evento (`skipped` = pedido já faturado, sem chamar o ERP) |
| `erp_call_duration_seconds{result=success\|error\|timeout}` | Histogram | Latência e resultado das chamadas ao ERP. Buckets até 10 s (o timeout é configurável) |

API e worker usam o **mesmo registry**, exposto em `GET /metrics` (fora do Swagger), com as métricas padrão do processo (CPU, memória, event loop). Os gauges da outbox são lidos do banco a cada scrape, com uma única consulta; se o banco falhar, mantêm o último valor.

**Traces (OpenTelemetry, exporter de console):** span HTTP e spans manuais `catalog.list`, `catalog.cache`, `catalog.db`, `checkout.create`, `checkout.reserve_stock`, `worker.process` e `erp.invoice`. O checkout salva o `traceparent` do span `checkout.create` na `outbox`, e o span do worker é criado como filho dele, ligando request e worker no mesmo trace. Cada retry gera um novo `worker.process`, irmão dos anteriores; ciclos com a outbox vazia não geram span.
- **Span HTTP manual (mudança da Fase 4):** criado por hooks do Fastify (`onRequest` abre, `onResponse` fecha), e não por instrumentação automática, que com ESM e `tsx` exigiria um loader no `--import`. O nome usa o template da rota (`GET /orders/:orderId/status`). Se o cliente enviar `traceparent`, o span continua o trace dele; a resposta não devolve o header. `/metrics` e `/docs` não geram span.
- **Atributos:** `order.id` nos spans do checkout, do worker e do ERP, e o resultado de cada etapa (`cache.result`, `checkout.result`, `stock.result`, `worker.result`, `erp.result`).
- **Erros:** só 5xx, exceções e falhas do ERP marcam o span como erro. Nas falhas do ERP, o código (`ERP_TIMEOUT` / `ERP_UNAVAILABLE`) vai no atributo `error.code` e na mensagem do status. 409 e 422 não são erro.
- `TRACING_CONSOLE_EXPORTER=false` desliga a impressão dos spans; o `traceId` continua nos logs e o `traceparent` na outbox.

### 10. Operação (só no README, sem implementação)
- **Dashboard:** latência p95 por rota, taxa de cache hit, checkouts por resultado, outbox pendente (`outbox_events{status="PENDENTE"}`), eventos na DLQ (`outbox_events{status="DLQ"}`), erros e latência do ERP.
- **Alertas:**
  - *DLQ com eventos:* `outbox_events{status="DLQ"} > 0` por 5 min (aviso);
  - *Outbox parada:* `outbox_events{status="PENDENTE"}` crescendo, ou `outbox_oldest_pending_age_seconds > 300` (crítico).
- **Runbook:** para "DLQ com eventos": como identificar o pedido, encontrar o erro nos logs pelo `orderId`/`correlationId`, verificar o ERP e reprocessar (SQL que volta a linha para `PENDENTE`).

## Contrato HTTP

| Rota | Sucesso | Erros |
|---|---|---|
| `GET /products` | 200 `{ items: [{ productId, name, priceCents, available }] }` | 500 |
| `POST /checkout` | 202 `{ orderId, status }` + header `Location` | 400 validação ou `Idempotency-Key` ausente, 409 `OUT_OF_STOCK`, 422 `PRODUCT_NOT_FOUND` / `IDEMPOTENCY_KEY_REUSED`, 500 |
| `GET /orders/{orderId}/status` | 200 `{ orderId, status, attempts, invoiceId, createdAt, updatedAt }` | 400 id inválido, 404 `ORDER_NOT_FOUND` |

Formato único de erro: `{ "error": { "code", "message", "details" }, "correlationId" }`.

O `lastError` não é exposto na rota de status (decidido na Fase 3): é um detalhe interno da integração com o ERP. Fica gravado em `orders.last_error` e na `outbox`, para os logs e o runbook.

## Testes principais
- **Cache:** primeira chamada MISS e segunda HIT; expira após o TTL; 20 chamadas simultâneas com cache vazio → 1 ida ao banco; invalida após checkout.
- **Checkout:** 202 com estoque decrementado e linha na outbox; 409 sem estoque (nada gravado); rollback de todos os itens quando um falha; 422 produto inexistente; 400 sem `Idempotency-Key`.
- **Idempotência:** mesma chave e mesmo body → mesmo pedido; mesma chave e body diferente → 422.
- **Concorrência:** 50 checkouts simultâneos de um produto com estoque 5 → exatamente 5×202, 45×409 e estoque 0; 10 requests simultâneos com a mesma chave → 1 pedido.
- **Worker:** ERP ok → `FATURADO`; ERP falha → retry com `attempts` incrementado; após 3 falhas → `DLQ` e pedido `PAGO`; evento duplicado não fatura duas vezes.

## Fora do escopo
Autenticação, pagamento real, front-end, deploy, ERP real, Redis, broker de mensageria, cancelamento e devolução de estoque, reprocessamento automático da DLQ e backoff exponencial.
