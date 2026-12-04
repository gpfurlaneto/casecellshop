# Plano — Visão geral das fases (Parte 1.B)

O projeto foi construído em fases, cada uma com um prompt principal e os ajustes necessários até os testes passarem e o código ser revisado. Ao fim de cada fase, a conversa foi exportada para `prompts/` e foi feito um commit.

Cada fase registra o que foi **planejado** (objetivo e escopo) e o que **aconteceu** (aceito, corrigido e validado).

---

## Fase 0 — Design ✅

**Objetivo:** definir a arquitetura e o escopo mínimo antes de gerar código.
**Resultado:** `DESIGN.md`

---

## Fase 1 — Projeto base e catálogo ✅

**Objetivo:** estrutura do projeto e `GET /products` com cache.

**Escopo planejado:**
- Projeto Node + TypeScript, docker compose com Postgres, tabelas e seed de produtos e estoque
- `GET /products` com cache em memória (TTL, anti-stampede)
- OpenAPI (Swagger em `/docs`) e o formato único de erro
- Testes do cache: MISS → HIT, expiração do TTL, 20 chamadas simultâneas → 1 ida ao banco

**Prompt:** `prompts/fase-1-catalogo.md`

**O que aconteceu:**
- **Decisões tomadas antes de codar** (perguntas e respostas no prompt): projeto em `casecellshop/`; ESM com `tsx`; ESLint + Prettier; `.env` lido por `node --env-file`; migrações e seed em SQL rodadas por scripts npm; só `products` e `stock` nesta fase; SKU no formato `CASE-<MODELO>-<COR>`, com `CHECK` no banco; 8 capas no seed, uma com estoque 0; lista completa ordenada por nome, sem paginação; TTL de 30 s configurável; header `X-Cache`; correlationId já nesta fase; shutdown gracioso; banco de teste separado (`casecellshop_test`).
- **Mudança em relação ao `DESIGN.md`:** fallback stale. Se o cache venceu e o banco falha, a API serve a última lista com `X-Cache: STALE` e um log de aviso, em vez de responder 500. Mantém coerência com a resposta da Parte 1.A. Sem lista anterior, responde 500.
- **Aceito como gerado:** cache single-flight com `generation` (uma carga iniciada antes do `invalidate()` não grava dado antigo no cache), handler central de erros, OpenAPI com o componente `ErrorResponse`.
- **Corrigido durante a fase:**
  - os headers da resposta saíram malformados no OpenAPI e foram reescritos no formato que o `@fastify/swagger` espera;
  - a ordenação por `name` colocava "iPhone" depois de "Moto" (collation diferencia maiúsculas), trocada por `lower(name)`;
  - o globalSetup dos testes lia o banco de dev; a trava que exige o sufixo `_test` barrou a execução antes de apagar o banco errado;
  - a opção depreciada `requestIdLogLabel` foi trocada por `LogController`;
  - a chave primária de `products` era o `sku` e passou a ser `id INTEGER GENERATED ALWAYS AS IDENTITY` (gerado por sequence). O `sku` continua `UNIQUE` e com o `CHECK` de formato, e `stock.product_id` passou a referenciar `products(id)`. Na API, `productId` agora é o id numérico, e o `sku` virou um campo adicional: `{ productId, sku, name, priceCents, available }`. A mudança foi feita direto na `001_create_catalog.sql`, porque ainda não havia deploy nem commit.
- **Validado:** 20 testes (11 unitários do cache e 9 de integração contra o Postgres), incluindo MISS → HIT, expiração do TTL, 20 chamadas simultâneas → 1 ida ao banco, STALE, 500 sem vazar detalhes internos, 404, correlationId e OpenAPI. Também validado manualmente no build: STALE com o container do Postgres parado, volta ao MISS quando ele sobe, `correlationId` nos logs e encerramento limpo no SIGTERM.
- **Fica para as próximas fases:** métricas de cache (Fase 4) e o teste "invalida após checkout" (Fase 2).

---

## Fase 2 — Checkout ✅

**Objetivo:** `POST /checkout` sem vender além do estoque e sem pedidos duplicados.

**Escopo planejado:**
- `POST /checkout` retornando 202 com `orderId` e `status: PAGO`
- Baixa de estoque com `UPDATE ... WHERE available >= qty`
- Idempotência pela `Idempotency-Key` com hash do body
- Gravação do pedido e da outbox na mesma transação, e invalidação do cache após o commit
- Testes de regra de negócio (409, 422, 400, rollback) e de concorrência (50 compras simultâneas → 5 aceitas; 10 requisições com a mesma chave → 1 pedido)

**Prompt:** `prompts/fase-2-checkout.md`

**O que aconteceu:**
- **Decisões tomadas antes de codar** (perguntas e respostas no prompt): body `{ items: [{ productId, quantity }] }` sem limite máximo de itens ou de quantidade; `productId` repetido → 400; campos desconhecidos ignorados; `Idempotency-Key` com a mesma regra do correlationId (1 a 128 caracteres em `[A-Za-z0-9._:-]`), ausente → 400 `IDEMPOTENCY_KEY_REQUIRED` e inválida → 400 `VALIDATION_ERROR`; `orderId` inteiro identity; resposta `{ orderId, status }` + `Location`; hash SHA-256 da forma canônica do body (itens ordenados por `productId`); o `INSERT ... ON CONFLICT` do pedido vem primeiro na transação, garantindo a chave antes da baixa de estoque; só checkouts aceitos ficam gravados; replay devolve o status atual com `Idempotent-Replayed: true`; chave sem expiração; precedência 400 → chave → 422 produto → 409; produto sem linha em `stock` → 409; preço unitário gravado no item (snapshot); `READ COMMITTED`; tabela `order_items`; status em TEXT com `CHECK`; `outbox` já completa para as Fases 3 e 4 (com `traceparent` nulo); payload da outbox com os itens e o total; cache invalidado só após o COMMIT de um pedido novo; logs `checkout.accepted` / `checkout.replayed` / `checkout.rejected` já nesta fase; banco de teste resetado (TRUNCATE + seed) antes de cada teste.
- **Decisão tomada durante a implementação, para revisão:** `productId` e `quantity` têm máximo de 2.147.483.647 (o limite do `INTEGER` do Postgres). Não é regra de negócio: sem ele, um número maior chegaria ao banco e viraria 500 em vez de 400.
- **Aceito como gerado:** repository com resultado discriminado (`created` / `existing` / `product_not_found` / `out_of_stock`), commit só em `created`, e a conexão descartada do pool se o `ROLLBACK` falhar; `preValidation` para o código próprio da chave ausente; `order_items` gravado com `unnest`.
- **Corrigido durante a fase:** nada; os testes passaram na primeira execução. Para garantir que os testes de concorrência provam algo, as proteções foram quebradas de propósito: com SELECT seguido de UPDATE, 14 dos 50 checkouts foram aceitos (em vez de 5); sem o `ON CONFLICT`, os 10 requests com a mesma chave não devolveram todos 202 com um único pedido. Em ambos os casos, o teste falhou.
- **Validado:** 59 testes (18 unitários e 41 de integração), sendo 39 novos: 202 com estoque, itens, total e outbox; 409 sem gravar nada; rollback de todos os itens; 409 sem linha em `stock`; 422 com todos os produtos inexistentes; 400 (sem chave, chave inválida, body inválido, `productId` repetido); replay com o mesmo pedido e o status atual; 422 chave reutilizada (com precedência sobre produto inexistente); chave liberada após uma recusa; invalidação do cache após checkout aceito (e não no replay ou na recusa); 50 simultâneos → 5×202, 45×409 e estoque 0; 10 com a mesma chave → 1 pedido; 20 pedidos com os mesmos produtos em ordens diferentes sem deadlock; OpenAPI. Também validado manualmente no build contra o banco de dev, com os logs mostrando `correlationId`, `event` e `orderId`.
- **Fica para as próximas fases:** `GET /orders/{id}/status` (o `Location` já aponta para ele) e o worker da outbox (Fase 3); métrica `checkout_total` e `traceparent` na outbox (Fase 4); as duas notas do README listadas na Fase 6.

---

## Fase 3 — Worker e status do pedido ✅

**Objetivo:** processar o pedido em segundo plano, enviando-o ao ERP fake, e permitir acompanhá-lo.

**Escopo planejado:**
- Worker no mesmo processo, lendo a outbox com `FOR UPDATE SKIP LOCKED`
- ERP fake (latência e falhas simuladas)
- Retry com `attempts` e `next_attempt_at`; após 3 falhas → `DLQ`
- `GET /orders/{id}/status`
- Testes: ERP ok → `FATURADO`; falha → retry; 3 falhas → DLQ; evento duplicado não fatura duas vezes

**Prompt:** `prompts/fase-3-worker.md`

**O que aconteceu:**
- **Decisões tomadas antes de codar** (perguntas e respostas na conversa): migração nova `003_add_order_billing.sql` (a 002 já estava commitada) com `invoice_id`, `attempts` e `last_error` em `orders`. O pedido guarda o próprio estado, porque a outbox pode ser limpa, e o worker atualiza `orders` e `outbox` na mesma transação.
  - **ERP fake:** fica em `src/modules/erp/`, injetável nos testes, com `idempotencyKey = orderId`. A nota é determinística (`NF-<orderId>`), então a mesma chave devolve a mesma nota sem precisar de `Map`. Latência e taxa de falha vêm de variáveis de ambiente (`ERP_FAILURE_RATE`, `ERP_MIN_LATENCY_MS`, `ERP_MAX_LATENCY_MS`) para demonstrar cada cenário sem mexer no código: com `0`, tudo chega a `FATURADO`; com `1`, tudo cai na DLQ.
  - **Timeout:** `ERP_TIMEOUT_MS` (2 s) com `AbortSignal.timeout`. O timeout conta como falha comum, com retry, o que é seguro porque o ERP é idempotente. Ele tem o código próprio `ERP_TIMEOUT`, separado de `ERP_UNAVAILABLE`, e o `last_error` fica no formato `"<CODIGO>: <mensagem>"`. Toda falha gera retry, porque não há recusa de negócio nesta entrega.
  - **Ciclos:** `setTimeout` encadeado (`WORKER_POLL_INTERVAL_MS`, 1 s), sem sobreposição de ciclos. Um erro no ciclo é logado (`worker.cycle_error`) e o loop continua. Cada evento tem a sua própria transação (`LIMIT 1 FOR UPDATE SKIP LOCKED`), com até `WORKER_BATCH_SIZE` (10) eventos por ciclo, e `runOnce()` devolve quantos processou.
  - **Retry e DLQ:** 3 tentativas no total; na 3ª falha, o evento vai para `DLQ`. O delay fixo é `WORKER_RETRY_DELAY_MS` (5 s), calculado no SQL. `attempts` conta todas as chamadas ao ERP, inclusive a que deu certo. O `last_error` é mantido depois do sucesso.
  - **Evento duplicado:** antes de chamar o ERP, o worker lê o status do pedido com `FOR UPDATE`. Se o pedido já estiver `FATURADO`, o evento é fechado sem chamar o ERP. O `UPDATE ... WHERE status = 'PAGO'` continua como proteção extra.
  - **Execução e shutdown:** o worker é iniciado só no `server.ts`; nos testes, é chamado por `runOnce()`. No shutdown, depois de `app.close()`, ele para de agendar e espera o evento em andamento terminar, antes de `pool.end()`.
  - **Logs:** `worker.invoiced` (com `invoiceId` e `attempt`), `worker.retry_scheduled` e `worker.dlq` (com `attempt` e `errorCode`), `worker.skipped_already_invoiced` e `worker.cycle_error`, todos com `orderId` e o `correlationId` lido da outbox.
  - **Rota `GET /orders/{orderId}/status`:** fica no módulo `orders`. O id é validado entre 1 e 2.147.483.647, com 400 fora disso e 404 `ORDER_NOT_FOUND` para pedido inexistente. A resposta não tem campo de status da outbox.
- **Mudança em relação ao `DESIGN.md`:** a rota de status **não** expõe `lastError`, porque é um detalhe interno da integração com o ERP (continua gravado no banco para os logs e o runbook). O contrato no `DESIGN.md` foi atualizado: `{ orderId, status, attempts, invoiceId, createdAt, updatedAt }`.
- **Decisões tomadas durante a implementação, para revisão:**
  - o `PG_INT_MAX` saiu de `checkout/routes.ts` para `shared/db.ts`, para ser usado também na rota de status;
  - o `invoiceWithTimeout` rejeita com `ERP_TIMEOUT` assim que o prazo vence, mesmo que o cliente do ERP ignore o `signal`, e qualquer erro inesperado do cliente vira `ERP_UNAVAILABLE`;
  - no shutdown, o ciclo em andamento termina o evento atual e não pega o próximo do lote, para caber no timeout de 10 s.
- **Corrigido durante a fase:** as proteções foram quebradas de propósito para conferir os testes, como na Fase 2.
  - Sem a checagem de status antes do ERP, o teste do evento duplicado falha. Ele também falha sem a checagem e sem o `WHERE status = 'PAGO'`.
  - Sem o `FOR UPDATE`, o teste dos dois workers simultâneos falha.
  - Trocar `SKIP LOCKED` por um `FOR UPDATE` simples **não** fez nenhum teste falhar: o segundo worker não duplica o evento, só fica esperando o lock. Foi acrescentado o teste "um evento preso no ERP não bloqueia o outro worker", que falha sem o `SKIP LOCKED`.
- **Validado:** 90 testes (26 unitários e 64 de integração), sendo 31 novos:
  - **Worker (13):**
    - ERP ok → `FATURADO` com `NF-<id>`, outbox `PROCESSADO` e log com `correlationId`;
    - outbox vazia → 0 eventos e limite de `batchSize`;
    - falha → retry agendado com `attempts` e `ERP_UNAVAILABLE`;
    - `next_attempt_at` no futuro não é processado;
    - falha seguida de sucesso;
    - 3 falhas → `DLQ` e pedido `PAGO`;
    - timeout → `ERP_TIMEOUT`;
    - evento duplicado → o ERP é chamado uma vez;
    - dois workers simultâneos sem duplicar eventos;
    - `SKIP LOCKED` sem bloqueio;
    - loop com `start`/`stop`, com o stop esperando o evento em andamento;
    - erro no ciclo não para o loop.
  - **Rota de status (10):** 200 antes e depois do faturamento e após uma falha (sem `lastError`), 404, 400 para 5 ids inválidos e OpenAPI.
  - **ERP fake (8):** mesma chave → mesma nota, taxa 0 e 1, latência, abort, timeout e conversão de erros.
  - **Validação manual no build contra o banco de dev:**
    - `ERP_FAILURE_RATE=0` → `FATURADO` com `attempts: 1`;
    - `ERP_FAILURE_RATE=1` → `retry_scheduled` (1, 2) e `dlq` (3), com o pedido `PAGO` e `attempts: 3`;
    - latência de 2,5 s → `ERP_TIMEOUT: sem resposta em 2000 ms`;
    - `correlationId` do checkout repetido nos logs do worker e `worker.stopped` no SIGTERM.
- **Fica para as próximas fases:** métricas `outbox_pending`, `worker_processed_total` e `erp_call_duration_seconds`, usando o `errorCode` para separar timeout de erro, e o span `worker.process` como filho do `traceparent` (Fase 4). No README (Fase 6): as variáveis `ERP_*` e `WORKER_*` para demonstrar os cenários, o runbook da DLQ (SQL que volta a linha para `PENDENTE`; o que fazer com `attempts` fica para decidir lá) e a limitação da transação aberta durante a chamada ao ERP.

---

## Fase 4 — Observabilidade ✅

**Objetivo:** conseguir acompanhar um pedido da requisição até o ERP.

**Escopo planejado:**
- Logs pino com `correlationId` e `orderId`, com o correlationId salvo na outbox e repetido nos logs do worker
- As 6 métricas em `GET /metrics`
- Spans do OpenTelemetry (exporter de console), com o `traceparent` na outbox ligando request e worker

**Prompt:** `prompts/fase-4-observabilidade.md`

**O que aconteceu:**
- **Decisões tomadas antes de codar** (perguntas e respostas na conversa):
  - **Traces:** OTel montado à mão (`@opentelemetry/api` + `sdk-trace-node`), inicializado no `server.ts`; `ConsoleSpanExporter` com `SimpleSpanProcessor`, ligado por `TRACING_CONSOLE_EXPORTER` (padrão `true`); `service.name` fixo em `casecellshop`. O `traceparent` de entrada é aceito, e a resposta não o devolve. Spans manuais: `catalog.list` → `catalog.cache` (`cache.result`) → `catalog.db` (só no MISS); `checkout.create` → `checkout.reserve_stock`; `worker.process` → `erp.invoice`. O `order.id` e o resultado de cada etapa vão nos spans do checkout, do worker e do ERP. Só 5xx, exceções e falhas do ERP marcam erro, e nas falhas do ERP o código (`ERP_TIMEOUT` / `ERP_UNAVAILABLE`) vai no `error.code` e na mensagem. A outbox guarda o contexto do `checkout.create`; o `worker.process` é filho dele (cada retry é um span irmão), e ciclos com a outbox vazia não geram span. Os logs de request e do worker levam o `traceId`.
  - **Métricas:** um único `Registry` (`shared/metrics.ts`), criado no `server.ts` e compartilhado pela API e pelo worker, com as métricas padrão do processo. Labels e buckets:
    - `http_request_duration_seconds`: template da rota e `unmatched`, sem `/metrics` e `/docs`, buckets padrão + 0,3 s;
    - `checkout_total`: `accepted`, `replayed`, `out_of_stock`, `product_not_found`, `idempotency_key_reused`, `invalid` (400) e `error` (5xx);
    - `erp_call_duration_seconds`: `[0.05 … 3, 5, 10]`.

    `/metrics` fica fora do Swagger, sem autenticação, com o log em `debug`.
  - **Logs:** `timestamp` em ISO 8601 e `level` em texto. Os logs automáticos do Fastify são desligados, e cada request gera um único `http.request` no `onResponse`. Os logs de sistema ficam sem `correlationId`.
- **Mudanças em relação ao `DESIGN.md`** (registradas na seção 9 e nos alertas da seção 10):
  - **span HTTP manual**, criado por hooks do Fastify (`onRequest`/`onResponse`), em vez de instrumentação automática, que com ESM e `tsx` exigiria um loader no `--import`;
  - `products_cache_total` ganhou `result=stale`;
  - `outbox_pending` foi **substituída** por `outbox_events{status=PENDENTE|DLQ}`, para o alerta "DLQ com eventos" medir quantos eventos continuam na DLQ;
  - nova `outbox_oldest_pending_age_seconds`, para o alerta "Outbox parada" (pendente há mais de 5 min);
  - `worker_processed_total` ganhou `result=skipped` (pedido já faturado, sem chamar o ERP).
- **Decisões tomadas durante a implementação, para revisão:**
  - versões do OTel: a linha 2.12 do SDK (`sdk-trace-node`, `resources`) com `@opentelemetry/api` 1.9, porque o SDK 2.12 ainda não aceita o `api` 1.10 (que é exigido pelo `core`/`resources` 3.x);
  - o contexto do span HTTP é ativado no `onRequest` **e de novo no `preHandler`**, porque o body é lido do socket fora do contexto do `onRequest`. Sem isso, com HTTP real, os spans manuais do checkout ficariam fora do trace do request;
  - o `request.log` é trocado por um filho com o `traceId` no `onRequest`, então todo log do request (inclusive `checkout.*`) leva o `traceId`;
  - `/metrics` e `/docs` também não geram span HTTP (mesma exclusão do histograma), para o scrape não encher o console;
  - os dois gauges da outbox compartilham **uma** consulta por scrape (`Promise` em andamento reaproveitada); se o banco falhar, mantêm o último valor e logam `metrics.outbox_stats_error`;
  - os logs de erro do handler central ganharam `event: 'http.error'`;
  - o provider é encerrado (`tracing.shutdown()`) no shutdown, depois do `pool.end()`;
  - nos testes, um setupFile (`tests/tracing.ts`) registra o provider com um `InMemorySpanExporter`, como o `server.ts` faz, para o checkout gravar um `traceparent` real.
- **Corrigido durante a fase:** o teste do checkout que esperava `traceparent: null` na outbox passou a exigir o formato W3C. As proteções foram quebradas de propósito para conferir os testes:
  - gravando `traceparent: null` na outbox, 5 testes falham (outbox do checkout, traceparent = `checkout.create`, worker filho do checkout, retries no mesmo trace e `traceId` nos logs do worker);
  - sem ativar o contexto do span HTTP (`onRequest`/`preHandler`), 3 testes falham (hierarquia do catálogo, do checkout e o `traceId` do worker).
- **Validado:** 121 testes (29 unitários e 92 de integração), sendo 31 novos:
  - **Métricas (12):** `/metrics` com todas as métricas, inclusive as do worker no mesmo registry; métricas padrão do processo; fora do Swagger; histograma HTTP com o template, `unmatched`, sem `/metrics`/`/docs` e com o bucket 0,3; cache `miss`/`hit`/`stale`; todos os resultados do checkout, inclusive `invalid` e `error`; gauges da outbox (PENDENTE com retry agendado, DLQ e idade); worker `invoiced`/`skipped`/`retried`/`dlq` e ERP `success`/`error`/`timeout`; uma consulta por scrape; último valor mantido com o banco fora; gauges ausentes sem fonte.
  - **Traces (14):** span HTTP SERVER com atributos e 404 sem erro; `traceparent` de entrada continuado e não devolvido; trace novo sem header; rota inexistente; `/metrics` e `/docs` sem span; 500 com erro e exceção; hierarquia do catálogo no MISS e no HIT; `checkout.create`/`reserve_stock` com `order.id` e o `traceparent` da outbox = `checkout.create`; `out_of_stock` sem erro; replay; `worker.process` filho do `checkout.create` e `erp.invoice` filho dele; 3 retries no mesmo trace com `ERP_UNAVAILABLE`; timeout com `ERP_TIMEOUT`; evento sem `traceparent` e outbox vazia; `skipped`.
  - **Logs (5):** `timestamp` ISO, `level` em texto e `event` em todo log; um único `http.request` com `correlationId` e `traceId`; `unmatched` e `/metrics` em `debug`; `traceId` no `checkout.accepted`; `correlationId` e `traceId` do checkout nos logs do worker.
  - **Validação manual no build** (API real na porta 3100, banco `casecellshop_test`, `ERP_FAILURE_RATE=1` e retry de 300 ms):
    - um `POST /checkout` com `traceparent` do cliente gerou o mesmo `traceId` em `POST /checkout` → `checkout.create` → `checkout.reserve_stock` e nos 3 `worker.process` (filhos do `checkout.create`) e `erp.invoice`, com `ERP_UNAVAILABLE`;
    - os logs `worker.retry_scheduled` (1, 2) e `worker.dlq` (3) saíram com o `correlationId` e o `traceId` do request;
    - `/metrics` mostrou `checkout_total{result="accepted"} 1`, `worker_processed_total` `retried 2` / `dlq 1`, `erp_call_duration_seconds_count{result="error"} 3` e `outbox_events{status="DLQ"} 1`;
    - o SIGTERM terminou com `server.shutdown` → `worker.stopped`.
- **Cenários de ponta a ponta (`http-requests-test/`):** scripts Node (`node cenarios.mjs <nº|todos>`, sem dependências) que sobem a API real com o worker, enviam as requests, esperam o worker e conferem respostas, banco, logs e métricas, com ✅/❌ em cada verificação:
  - ambiente isolado: API na porta 3100 e um Postgres próprio (container `casecellshop-cenarios-db`, porta 5433), sem tocar no banco de dev nem no de teste;
  - cada cenário zera o banco, sobe a API no seu modo (`normal`, `erp-falhando`, `erp-lento`, `erp-demorado`, `cache-curto`, em `lib/ambiente.mjs`), executa o roteiro e imprime as verificações, os logs do pedido e as métricas diferentes de zero;
  - os logs da API (JSON e spans) ficam em `/tmp/casecellshop-cenarios/<cenário>.log`;
  - cenários: `01-catalogo-cache` (MISS → HIT e invalidação), `02-checkout-faturamento`, `03-idempotencia`, `04-sem-oversell`, `05-recusas-e-erros` (409, 422, 400, 404), `06-evento-repetido`, `07-trace` (`traceparent` do cliente até o ERP), `08-erp-falhando-dlq` (retry, DLQ e reprocessamento), `09-erp-timeout`, `10-shutdown-gracioso` (Ctrl+C no meio do ERP), `11-queda-forcada` (`kill -9` no meio do ERP, sem nota duplicada) e `12-banco-fora` (STALE, 500 sem detalhes, worker vivo e recuperação);
  - o `README.md` da pasta explica como executar, o ambiente isolado e o que cada cenário mostra.
- **Fica para as próximas fases:**
  - **Revisão (Fase 5):** os logs que o próprio Fastify emite no `listen` ("Server listening at ...") não têm `event`.
  - **README (Fase 6):** dashboard e alertas com `outbox_events{status}` e `outbox_oldest_pending_age_seconds`; `TRACING_CONSOLE_EXPORTER`; e como seguir um pedido pelo `traceId` / `correlationId` (logs → trace → `/metrics`).

---

## Fase 5 — Revisão crítica ✅

**Objetivo:** procurar falhas de concorrência, idempotência e tratamento de erro antes da entrega.

**Escopo planejado:**
- Pedir à IA uma revisão do código com foco em condições de corrida, idempotência e falhas
- Avaliar cada apontamento e decidir o que aceitar

**Melhorias a avaliar (registradas na Fase 4):**
- **Backoff do worker após erro de ciclo:** com o banco fora, o worker grava um `worker.cycle_error` por segundo (cenário `http-requests-test/cenarios/12-banco-fora.mjs`). Em produção, ele deveria espaçar as tentativas após erros (1 s, 2 s, 4 s... até um limite) e voltar ao intervalo normal quando o banco responder. **Decisão:** TODO (Fase 6, item 2).

**Prompt:** `prompts/fase-5-revisao.md`

**O que aconteceu:**
- **Revisão:** a IA leu `DESIGN.md`, `PLANO.md`, as migrações e todo o `src/`, procurando condições de corrida, quebras de idempotência e falhas sem tratamento. Cada apontamento veio com o cenário que o provoca e opções de correção, e a decisão (corrigir ou TODO) foi tomada item a item.
- **Apontamentos e decisões:**

  | # | Gravidade | Apontamento | Decisão |
  |---|---|---|---|
  | 1 | Alta | Evento com erro que não vem do ERP (banco no `markInvoiced`/`COMMIT`, bug) faz ROLLBACK sem contar a tentativa e volta sempre primeiro: se o erro persistir, trava a outbox e nunca chega à DLQ | TODO |
  | 2 | Alta | Sem backoff após erro de ciclo (um `worker.cycle_error` por segundo com o banco fora) | TODO |
  | 3 | Média | Pool do Postgres sem timeouts: com o banco travado ou o pool esgotado, requests e worker esperam para sempre | TODO |
  | 4 | Média | Log "Server listening at ..." do Fastify sem `event` | TODO |
  | 5 | Média | Evento na DLQ por `ERP_TIMEOUT` pode já estar faturado no ERP (pedido continua `PAGO`) | TODO (README) |
  | 6 | Média | Reprocessar a DLQ com `attempts = 3` manda o evento de volta à DLQ na primeira nova falha | TODO (runbook) |
  | 7 | Baixa | `total_cents` acima do limite do `INTEGER` gera 500 em vez de 4xx | TODO |
  | 8 | Baixa | `PLANO.md` citava os cenários manuais antigos (`.http`) | Corrigido |

- **Conferido e correto (sem mudança):**
  - **Concorrência:** baixa de estoque atômica, em ordem crescente de `productId`; checkout e worker não travam as mesmas linhas, então não há deadlock entre eles; `SKIP LOCKED` + `FOR UPDATE` no pedido + `WHERE status = 'PAGO'` no worker; o `generation` do cache impede que uma carga iniciada antes do `invalidate()` grave a lista antiga.
  - **Idempotência:** com a mesma chave em paralelo, o segundo request espera no índice único; após o COMMIT do primeiro, a nova leitura (`READ COMMITTED`) acha o pedido; após um ROLLBACK, cria o próprio. Com o resultado do COMMIT incerto (500), repetir com a mesma chave devolve o pedido (replay) ou o cria. Queda entre a resposta do ERP e o COMMIT: o evento é tentado de novo com a mesma chave e recebe a mesma nota.
  - **Falhas:** o `invoiceWithTimeout` não deixa rejeição sem tratamento na disputa entre resposta e timeout; a ordem do shutdown (`app.close` → `worker.stop` → `pool.end` → `tracing.shutdown`) espera o evento em andamento; as métricas do worker só são contadas depois do COMMIT.
- **Código:** nenhuma mudança em `src/`, `db/` ou nos testes; os 7 TODOs foram para a Fase 6.

---

## Fase 6 — README ✅

**Objetivo:** documentar como rodar, as decisões e a operação.

**Escopo planejado:**
- Como rodar, decisões (resumo do `DESIGN.md`), limitações e a nota sobre o pagamento
- Dashboard, 2 alertas e 1 runbook
- Nota sobre os ids (decidida na Fase 2): `productId` e `orderId` são inteiros (identity) por se tratar de um app de exemplo, não de um app real; em produção seriam UUIDs (não expõem o volume de pedidos nem permitem adivinhar ids)
- Nas limitações (decidida na Fase 2): "Só checkouts aceitos ficam associados à Idempotency-Key; um checkout recusado (409/422) não grava nada e pode ser repetido com a mesma chave."

**Melhorias (TODOs), a mencionar no README (decididas na Fase 5):**
1. **Evento com erro persistente trava a outbox:** um erro que não vem do ERP (falha de banco no `markInvoiced`/`COMMIT`, pedido não encontrado, bug) faz ROLLBACK sem incrementar `attempts` nem mudar `next_attempt_at`, e o ciclo interrompe o lote. Como o evento é o mais antigo, volta primeiro no próximo ciclo: se o erro persistir, nunca chega à DLQ, o ERP é chamado a cada ciclo e nenhum outro pedido é faturado. Melhoria: gravar a falha numa nova transação (`attempts + 1`, `last_error = "WORKER_ERROR: ..."`, reagendar ou DLQ pela regra das 3 tentativas) e seguir o lote.
2. **Backoff do worker após erro de ciclo:** com o banco fora, sai um `worker.cycle_error` por segundo. Melhoria: espaçar os ciclos após erros (1 s, 2 s, 4 s... até um limite) e voltar ao `WORKER_POLL_INTERVAL_MS` no primeiro ciclo bem-sucedido.
3. **Timeouts do pool do Postgres:** sem `connectionTimeoutMillis` (padrão 0, espera infinita por conexão), `statement_timeout` e `idle_in_transaction_session_timeout`, um banco travado ou o pool esgotado deixam requests e worker esperando para sempre (e o shutdown estoura os 10 s). O `idle_in_transaction_session_timeout` precisa ser maior que o timeout do ERP, porque a transação do worker fica aberta durante a chamada.
4. **Log do Fastify sem `event`:** o "Server listening at ..." emitido pelo próprio Fastify não tem `event`. Melhoria: um `mixin` do pino com um `event` padrão para logs sem `event` próprio.
5. **DLQ por timeout pode já estar faturada (limitações e runbook):** se as 3 chamadas estouram o timeout depois de o ERP ter emitido a nota, o evento vai para a DLQ e o pedido continua `PAGO`. Reprocessar é seguro (a mesma chave devolve a mesma nota); a correção definitiva é a reconciliação com o ERP (fora do escopo).
6. **Runbook da DLQ zera `outbox.attempts`:** o SQL que volta a linha para `PENDENTE` deve zerar `outbox.attempts` (senão a primeira nova falha a devolve à DLQ, tentativa 4 ≥ 3) e manter `orders.attempts` como histórico.
7. **`total_cents` acima do `INTEGER`:** se a soma de quantidade × preço passa de 2.147.483.647, o INSERT falha e o checkout responde 500 em vez de 4xx (só com estoque suficiente, o que o seed não tem). Melhoria: validar o total antes de gravar (422) ou usar `BIGINT`.

**O que aconteceu:**
- **Decisões tomadas antes de escrever** (perguntas e respostas na conversa, que não foi exportada):
  - `README.md` na raiz do repositório, em português, com as seções: resumo, variáveis de ambiente, como rodar, checklist da Parte 1.B, contrato HTTP com exemplos `curl`, arquitetura (diagrama Mermaid), decisões e trade-offs, observabilidade, operação, testes e cenários, limitações, melhorias conhecidas e uso de IA.
  - **Checklist da Parte 1.B:** só os 3 grupos do PDF (API, cache e contrato; observabilidade; concorrência, assíncrono e entrega). Cada item tem ✅ e, logo abaixo, como foi atendido e a simplificação, quando há.
  - **Decisões:** uma linha por decisão, com link para o `DESIGN.md`, mais uma linha com as mudanças em relação a ele.
  - **Operação** (seção 10 do `DESIGN.md`): dashboard e os 2 alertas em tabelas PromQL, os alertas com a coluna "Primeira ação", e o runbook da DLQ em 5 passos, com o SQL que zera `outbox.attempts` (TODO 6) e o aviso de que um timeout pode já estar faturado (TODO 5).
  - **"Como seguir um pedido":** saída real, encurtada, do cenário `08-erp-falhando-dlq` (logs e spans de `/tmp/casecellshop-cenarios/08-erp-falhando-dlq.log`), sem subir a API no banco de dev.
  - **Limitações:** além das previstas, o evento com erro que não vem do ERP (TODO 1) e o backoff, inclusive após erro de ciclo (TODO 2), já com a melhoria. Nos ids inteiros, a nota de que, sem autenticação, dá para consultar qualquer pedido trocando o número.
  - **Melhorias conhecidas:** uma linha por TODO (problema → melhoria), só os que não estão em Limitações nem no runbook (TODOs 3, 4 e 7).
  - **Variáveis de ambiente:** tabela resumida com link para o `.env.example`; a coluna "Demo" tem só o valor que provoca o cenário.
  - **Testes:** uma linha por grupo, sem citar o número de testes; os cenários de `http-requests-test/` numa frase com link para o README deles.
  - **Prompts:** uma seção no README, sem `PROMPTS.md`, listando os arquivos de `prompts/`. O `fase-5-revisao.md` não foi gerado (esquecido), e a conversa desta fase não foi exportada.
- **Validado:** README formatado pelo Prettier; `typecheck` e `npm test` sem mudanças. O `npm run lint` acusa erros que já existiam nos scripts de `http-requests-test/`, que esta fase não alterou.

---

## Revisão crítica geral ✅

Pontos que exigiram validação humana:

- **Concorrência:** conferi que a baixa de estoque é um atomic update (`UPDATE ... WHERE available >= qty`), sem SELECT antes, e que os itens são atualizados em ordem de `productId`, para evitar deadlock entre pedidos com os mesmos produtos. No worker, conferi o `FOR UPDATE SKIP LOCKED` com um evento por transação. Aceitei, como limitação documentada, a transação aberta durante a chamada ao ERP. Para ter certeza de que os testes provam algo, as proteções foram quebradas de propósito, e os testes falharam.
- **Idempotência:** decidi que o `INSERT ... ON CONFLICT DO NOTHING` da chave é o primeiro passo da transação, e que a chave de um checkout recusado não fica gravada (o cliente pode tentar de novo com a mesma chave). No worker, a proteção é dupla: o `UPDATE ... WHERE status = 'PAGO'` e a chave `orderId` enviada ao ERP, que devolve a mesma nota. Validei o caso mais difícil, a queda no meio da chamada ao ERP: com `kill -9`, a transação é desfeita e, ao subir de novo, o pedido é faturado uma vez só, com a mesma nota. No reprocessamento da DLQ, decidi zerar `outbox.attempts` e manter `orders.attempts` como histórico.
- **Propagação de contexto (correlationId e traceparent):** conferi que o `traceparent` é lido dentro do span `checkout.create` e gravado na outbox na mesma transação, e que o worker cria o `worker.process` como filho dele. Com um `traceparent` fixo enviado pelo cliente, segui o pedido nos logs e nos spans até a chamada ao ERP. O `correlationId` também é gravado na outbox e repetido nos logs do worker, então um pedido pode ser filtrado do request até o faturamento.
- **Validação de ponta a ponta:** os testes automatizados chamam o worker direto, sem o processo real rodando. Para ver o sistema funcionando de verdade, comecei com testes manuais (arquivos `.http` e comandos para ler logs e métricas), mas eram muitos passos e o resultado era difícil de conferir. Troquei por cenários automáticos em `http-requests-test/`, que sobem a API real com o worker, num Postgres próprio, e conferem respostas, banco, logs e métricas: catálogo e cache, idempotência, oversell, recusas, evento repetido, trace, DLQ e reprocessamento, timeout do ERP, shutdown gracioso, queda forçada e banco fora do ar. Essa validação mostrou pontos que os testes não mostravam: o `tsx watch` (`npm run dev`) mata o processo no Ctrl+C, então o shutdown gracioso só pode ser visto sem ele; as métricas da outbox vêm do banco e não zeram quando a API reinicia; e um produto do seed sem estoque fazia um cenário falhar. Para rodar: `cd http-requests-test && node cenarios.mjs todos` (~1 min; precisa do Docker).
