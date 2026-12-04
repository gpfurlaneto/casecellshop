# CaseCellShop — Parte 1.B

API de uma loja de capas de celular, feita para a mini-tarefa prática do desafio técnico sênior (backend):

- `GET /products`: catálogo com cache em memória (TTL, single-flight e fallback stale);
- `POST /checkout`: cria o pedido sem vender além do estoque, com `Idempotency-Key`, e responde `202 Accepted`;
- `GET /orders/{orderId}/status`: acompanha o pedido enquanto um worker o envia ao ERP fake, com retry e DLQ.

**Stack:** Node.js 22 (ESM, `tsx`), TypeScript, Fastify + TypeBox, Postgres 16 com `pg` e SQL puro (sem ORM), Vitest, pino, prom-client e OpenTelemetry.

**Com a API no ar:** Swagger em [`http://localhost:3000/docs`](http://localhost:3000/docs) (OpenAPI em `/docs/json`) e métricas Prometheus em [`http://localhost:3000/metrics`](http://localhost:3000/metrics).

As decisões de arquitetura estão em [`specs/DESIGN.md`](specs/DESIGN.md), e o histórico de cada fase (o que foi decidido, corrigido e validado) está em [`specs/PLANO.md`](specs/PLANO.md). As respostas da Parte 1.A estão em [`III. Desafio - Senior (Backend).md`](<III. Desafio - Senior (Backend).md>).

---

## Variáveis de ambiente

Ficam no `.env`, copiado de [`.env.example`](.env.example), onde cada variável está explicada. Sem o `.env`, valem os padrões do código, que são os mesmos do exemplo.

| Variável                                    | Padrão                  | Para que serve                                                                                   | Demo                                              |
| ------------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------- |
| `PORT` / `HOST`                             | `3000` / `0.0.0.0`      | Porta e interface da API                                                                         |                                                   |
| `LOG_LEVEL`                                 | `info`                  | Nível mínimo dos logs                                                                            |                                                   |
| `TRACING_CONSOLE_EXPORTER`                  | `true`                  | Imprime os spans no console                                                                      | `false` → só os logs (o `traceId` continua neles) |
| `DATABASE_URL`                              | `.../casecellshop`      | Banco da API, do worker e dos scripts `db:*`                                                     |                                                   |
| `TEST_DATABASE_URL`                         | `.../casecellshop_test` | Banco do `npm test`, **apagado e recriado** a cada execução (o nome precisa terminar em `_test`) |                                                   |
| `CATALOG_CACHE_TTL_MS`                      | `30000`                 | TTL do cache do catálogo                                                                         |                                                   |
| `WORKER_POLL_INTERVAL_MS`                   | `1000`                  | Intervalo entre os ciclos do worker                                                              |                                                   |
| `WORKER_BATCH_SIZE`                         | `10`                    | Máximo de eventos por ciclo                                                                      |                                                   |
| `WORKER_RETRY_DELAY_MS`                     | `5000`                  | Espera antes de tentar de novo após uma falha no ERP                                             | `500` → DLQ em poucos segundos                    |
| `ERP_TIMEOUT_MS`                            | `2000`                  | Tempo máximo de espera pelo ERP                                                                  |                                                   |
| `ERP_FAILURE_RATE`                          | `0.2`                   | Proporção de falhas do ERP fake                                                                  | `0` → tudo `FATURADO`; `1` → DLQ                  |
| `ERP_MIN_LATENCY_MS` / `ERP_MAX_LATENCY_MS` | `100` / `1500`          | Latência simulada do ERP fake                                                                    | `2500` / `2500` → `ERP_TIMEOUT`                   |

As variáveis `ERP_FAILURE_RATE` e `ERP_*_LATENCY_MS` existem só por causa do ERP fake. Os cenários de [`http-requests-test/`](http-requests-test/README.md) já sobem a API com essas combinações sozinhos.

---

## Como rodar

Requisitos: Node.js 22.9+ e Docker.

```bash
cp .env.example .env      # o .env é lido via --env-file e não vai para o git
docker compose up -d      # só o Postgres; API e worker rodam localmente
npm install
npm run db:migrate && npm run db:seed
npm run dev               # API + worker em http://localhost:3000
```

Outros comandos:

```bash
npm test                  # testes (precisam do Postgres no ar; usam TEST_DATABASE_URL)
npm run typecheck && npm run lint
npm run build && npm start
```

O seed cria 8 capas (`productId` de 1 a 8), uma delas (`CASE-A55-PNK`) com estoque 0.

---

## Checklist da Parte 1.B

### Back-end — API, cache e contrato

- ✅ **`GET /products` retorna produtos e usa cache com TTL ou estratégia equivalente.**
  - **Como:** cache em memória com TTL de 30 s, single-flight contra o stampede, invalidação após o COMMIT de um checkout e header `X-Cache` (`HIT`/`MISS`/`STALE`).
  - **Simplificação:** um `Map` no processo em vez de Redis; com várias instâncias, cada uma teria o seu cache.
  - **Link:** [rota e X-Cache](src/modules/catalog/routes.ts#L17) · [single-flight](src/modules/catalog/cache.ts#L37) · [TTL](src/modules/catalog/cache.ts#L61) · [fallback STALE](src/modules/catalog/cache.ts#L67) · [invalidate()](src/modules/catalog/cache.ts#L50) · [invalidação após o COMMIT](src/app.ts#L84)
- ✅ **`POST /checkout` inicia uma compra e retorna 202 Accepted com orderId/status.**
  - **Como:** grava pedido, itens, baixa de estoque e outbox numa transação e responde `202 { orderId, status: "PAGO" }` com o header `Location`.
  - **Simplificação:** o pagamento está fora do escopo, então o pedido já nasce `PAGO`.
  - **Link:** [rota](src/modules/checkout/routes.ts#L45) · [header Location](src/modules/checkout/routes.ts#L107) · [transação (BEGIN/COMMIT)](src/modules/checkout/repository.ts#L35)
- ✅ **`GET /orders/{orderId}/status` permite acompanhar o processamento.**
  - **Como:** devolve `status` (`PAGO` → `FATURADO`), `attempts`, `invoiceId` e as datas, atualizados pelo worker.
  - **Link:** [rota](src/modules/orders/routes.ts#L32) · [consulta](src/modules/orders/repository.ts#L29)
- ✅ **Há OpenAPI ou contrato equivalente com schemas de sucesso e erro.**
  - **Como:** OpenAPI gerado dos schemas TypeBox (Swagger em `/docs`), com o componente `ErrorResponse` em todas as respostas de erro.
  - **Link:** [registro do Swagger](src/app.ts#L52) · [Swagger UI em /docs](src/app.ts#L70) · [ErrorResponse](src/shared/errors.ts#L5) · [schemas do checkout](src/modules/checkout/routes.ts#L12)

### Observabilidade

- ✅ **Logs estruturados incluem correlationId/requestId e orderId quando existir.**
  - **Como:** logs pino em JSON com `event`, `correlationId`, `traceId` e `orderId`; o `correlationId` é salvo na outbox e repetido nos logs do worker.
  - **Link:** [correlationId](src/shared/correlation-id.ts#L10) · [traceId no log do request](src/shared/http-observability.ts#L70) · [checkout.accepted com orderId](src/modules/checkout/service.ts#L90)
- ✅ **Há métricas relevantes, incluindo cache hit/miss e processamento de checkout/fila.**
  - **Como:** prom-client em `/metrics` com latência HTTP, cache, checkouts por resultado, outbox (pendentes, DLQ, idade), worker e ERP.
  - **Link:** [products_cache_total](src/shared/metrics.ts#L61) · [checkout_total](src/shared/metrics.ts#L67) · [worker_processed_total](src/shared/metrics.ts#L73) · [erp_call_duration_seconds](src/shared/metrics.ts#L79) · [outbox_events](src/shared/metrics.ts#L117) · [outbox_oldest_pending_age_seconds](src/shared/metrics.ts#L129)
- ✅ **Há trace/span real ou stub justificado ligando request, cache, repo fake e worker.**
  - **Como:** spans OpenTelemetry reais; o `traceparent` do checkout vai na outbox e o worker continua o mesmo trace até o ERP.
  - **Simplificação:** os spans são impressos no console (sem coletor), e o span HTTP é criado à mão, sem instrumentação automática.
  - **Link:** [span HTTP](src/shared/http-observability.ts#L56) · [catalog.list/cache/db](src/modules/catalog/service.ts#L51) · [checkout.create](src/modules/checkout/service.ts#L52) · [traceparent na outbox](src/modules/checkout/repository.ts#L124) · [checkout.reserve_stock](src/modules/checkout/repository.ts#L146) · [worker.process filho do traceparent](src/modules/worker/worker.ts#L99)
- ✅ **README inclui exemplo de dashboard, alerta ou runbook para Datadog ou equivalente.**
  - **Como:** dashboard e alertas em PromQL e o runbook da DLQ, na seção [Operação](#operação).
  - **Simplificação:** só a documentação; não há Prometheus, Grafana nem Datadog configurados.
  - **Link:** [Operação](#operação) · [métricas usadas](src/shared/metrics.ts#L54)

### Concorrência, assíncrono e entrega

- ✅ **Checkout evita venda além do estoque usando atomic update, lock, reserva ou simulação coerente.**
  - **Como:** `UPDATE stock ... WHERE available >= $qty` no Postgres, item a item em ordem de `productId`; sem linha atualizada → ROLLBACK e 409.
  - **Simplificação:** baixa definitiva em vez de reserva com prazo, porque sem pagamento não há espera a cobrir.
  - **Link:** [atomic update da baixa de estoque](src/modules/checkout/repository.ts#L153)
- ✅ **Há idempotência simples para retries ou duplo clique e worker simulando envio ao ERP.**
  - **Como:** `Idempotency-Key` única com hash do body; o worker lê a outbox com `SKIP LOCKED`, só fatura pedido `PAGO` e chama o ERP fake com `idempotencyKey = orderId`.
  - **Simplificação:** a própria tabela `outbox` faz o papel da fila, e o worker roda no processo da API.
  - **Link:** [ON CONFLICT da Idempotency-Key](src/modules/checkout/repository.ts#L63) · [hash SHA-256 do body](src/modules/checkout/hash.ts#L21) · [FOR UPDATE SKIP LOCKED](src/modules/worker/repository.ts#L30) · [trava do pedido](src/modules/worker/repository.ts#L38) · [WHERE status = 'PAGO'](src/modules/worker/repository.ts#L66) · [idempotencyKey = orderId](src/modules/worker/worker.ts#L194) · [ERP fake (NF-orderId)](src/modules/erp/fake.ts#L26)
- ✅ **Testes automatizados cobrem regra de negócio, cache e concorrência.**
  - **Como:** Vitest contra um Postgres real (sem mock de banco), incluindo compras simultâneas e workers concorrentes; ver [Testes](#testes-e-cenários-de-ponta-a-ponta).
  - **Link:** [20 chamadas → 1 carga](tests/unit/cache.test.ts#L51) · [MISS → HIT](tests/integration/products.test.ts#L18) · [invalidação após checkout](tests/integration/checkout.test.ts#L403) · [idempotência](tests/integration/checkout.test.ts#L338) · [50 checkouts simultâneos](tests/integration/checkout.test.ts#L440) · [retry e DLQ](tests/integration/worker.test.ts#L110) · [evento duplicado](tests/integration/worker.test.ts#L227) · [trace do worker](tests/integration/tracing.test.ts#L214)
- ✅ **README documenta decisões, trade-offs, limitações, instruções para rodar e prompts de IA.**
  - **Como:** seções [Decisões](#decisões-e-trade-offs), [Limitações](#limitações-e-simplificações), [Como rodar](#como-rodar) e [Uso de IA](#uso-de-ia-e-prompts).
  - **Link:** [Decisões](#decisões-e-trade-offs) · [Limitações](#limitações-e-simplificações) · [Como rodar](#como-rodar) · [Uso de IA](#uso-de-ia-e-prompts) · [specs/DESIGN.md](specs/DESIGN.md) · [prompts/](prompts/)

---

## Contrato HTTP

| Rota                           | Sucesso                                                                        | Erros                                                                                                                            |
| ------------------------------ | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `GET /products`                | 200 `{ items: [{ productId, sku, name, priceCents, available }] }` + `X-Cache` | 500                                                                                                                              |
| `POST /checkout`               | 202 `{ orderId, status }` + `Location` (`Idempotent-Replayed: true` no replay) | 400 `VALIDATION_ERROR` / `IDEMPOTENCY_KEY_REQUIRED`, 409 `OUT_OF_STOCK`, 422 `PRODUCT_NOT_FOUND` / `IDEMPOTENCY_KEY_REUSED`, 500 |
| `GET /orders/{orderId}/status` | 200 `{ orderId, status, attempts, invoiceId, createdAt, updatedAt }`           | 400 `VALIDATION_ERROR`, 404 `ORDER_NOT_FOUND`                                                                                    |

Todo erro tem o mesmo formato: `{ "error": { "code", "message", "details" }, "correlationId" }`. O header `x-correlation-id` é aceito na entrada (ou gerado) e devolvido na resposta.

```bash
# Catálogo: MISS na primeira chamada, HIT na segunda
curl -i http://localhost:3000/products

# Checkout (repetir com a mesma chave e o mesmo body devolve o mesmo pedido)
curl -i -X POST http://localhost:3000/checkout \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: pedido-123' \
  -d '{"items":[{"productId":1,"quantity":2}]}'
# HTTP/1.1 202 Accepted
# location: /orders/1/status
# {"orderId":1,"status":"PAGO"}

# Produto sem estoque (seed)
curl -s -X POST http://localhost:3000/checkout \
  -H 'Content-Type: application/json' -H 'Idempotency-Key: pedido-456' \
  -d '{"items":[{"productId":8,"quantity":1}]}'
# {"error":{"code":"OUT_OF_STOCK","message":"Estoque insuficiente para o produto","details":{"productId":8}},"correlationId":"..."}

# Status do pedido (PAGO logo após o checkout, FATURADO depois do worker)
curl -s http://localhost:3000/orders/1/status

# Métricas
curl -s http://localhost:3000/metrics | grep -E '^(products_cache_total|checkout_total|worker_processed_total|outbox_events)'
```

---

## Arquitetura

```mermaid
flowchart LR
    C[Cliente] -->|GET /products| API
    C -->|POST /checkout| API
    C -->|GET /orders/:id/status| API

    subgraph Processo Node
        API[API Fastify]
        Cache[(Cache em memória<br/>TTL 30 s)]
        W[Worker<br/>a cada 1 s]
    end

    API <--> Cache
    API -->|"BEGIN: pedido + itens +<br/>baixa de estoque + outbox<br/>COMMIT"| PG[(Postgres<br/>products, stock,<br/>orders, outbox)]
    W -->|"FOR UPDATE SKIP LOCKED"| PG
    W -->|"idempotencyKey = orderId<br/>timeout 2 s"| ERP[ERP fake]
    W -->|"FATURADO, ou retry,<br/>ou DLQ após 3 falhas"| PG
```

O checkout grava o pedido e o evento na `outbox` na mesma transação e responde 202 na hora. O worker, no mesmo processo, lê os eventos pendentes, chama o ERP e muda o pedido para `FATURADO`. Se o ERP falhar, agenda nova tentativa; na 3ª falha, o evento vai para a DLQ e o pedido continua `PAGO`.

---

## Decisões e trade-offs

Uma linha por decisão; a escolha, as alternativas descartadas e o porquê estão em [`specs/DESIGN.md`](specs/DESIGN.md).

1. **Postgres em vez de dados em memória:** com uma única thread do Node, o teste de concorrência passaria sem provar nada; com o banco, a corrida é real.
2. **Cache em memória em vez de Redis:** um único container; TTL, invalidação após o COMMIT e single-flight são as mesmas ideias, ao custo de um cache por instância.
3. **Atomic update condicional em vez de SELECT + UPDATE, `FOR UPDATE` ou lock distribuído:** checagem e baixa numa só instrução, sem janela para corrida e sem infraestrutura extra.
4. **`Idempotency-Key` obrigatória com hash do body:** `ON CONFLICT` garante um pedido por chave, e o hash separa o retry legítimo (replay) do reuso indevido (422).
5. **Outbox no Postgres em vez de fila em memória ou RabbitMQ:** pedido e evento são gravados juntos ou nenhum dos dois (sem pedido ou mensagem fantasma), sem broker.
6. **Pagamento fora do escopo:** o pedido nasce `PAGO`; em produção nasceria `AGUARDANDO_PAGAMENTO`, com reserva de estoque com prazo.
7. **Retry com delay fixo e DLQ após 3 falhas, sem cancelamento:** o pedido nunca se perde; fica `PAGO` na DLQ aguardando o runbook.
8. **Worker no processo da API em vez de relay + RabbitMQ + consumer:** um único `npm run dev`; em produção, seriam processos separados com o broker entre eles.
9. **OpenTelemetry com spans manuais e exporter de console:** a instrumentação automática com ESM e `tsx` exigiria um loader; o console basta para mostrar o trace ponta a ponta.

**Mudanças em relação ao DESIGN durante a implementação** (motivos no PLANO): fallback `STALE` do cache com o banco fora; `lastError` fora da rota de status; span HTTP manual; `outbox_pending` trocada por `outbox_events{status}` e nova `outbox_oldest_pending_age_seconds`.

---

## Observabilidade

**Logs** (pino, JSON): todo log tem `timestamp` (ISO), `level` (texto) e `event`. Os de request e do worker levam `correlationId` e `traceId`, e `orderId` quando existe. Cada request gera um único `http.request`; logs de sistema (início, parada, erro de ciclo) ficam sem `correlationId`.

**Métricas** (`GET /metrics`, um único registry para API e worker):

| Métrica                                                          | O que mede                                                                                                                          |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `http_request_duration_seconds{method,route,status_code}`        | Latência por rota (template da rota), com bucket de 0,3 s                                                                           |
| `products_cache_total{result=hit\|miss\|stale}`                  | Resultado do cache do catálogo                                                                                                      |
| `checkout_total{result=...}`                                     | Checkouts por resultado (`accepted`, `replayed`, `out_of_stock`, `product_not_found`, `idempotency_key_reused`, `invalid`, `error`) |
| `outbox_events{status=PENDENTE\|DLQ}`                            | Eventos aguardando o worker e eventos na DLQ                                                                                        |
| `outbox_oldest_pending_age_seconds`                              | Idade do evento pendente mais antigo                                                                                                |
| `worker_processed_total{result=invoiced\|retried\|dlq\|skipped}` | O que o worker fez com cada evento                                                                                                  |
| `erp_call_duration_seconds{result=success\|error\|timeout}`      | Latência e resultado das chamadas ao ERP                                                                                            |

**Traces** (OpenTelemetry): span HTTP e spans `catalog.list` → `catalog.cache` → `catalog.db`, `checkout.create` → `checkout.reserve_stock` e `worker.process` → `erp.invoice`. O `traceparent` do `checkout.create` é gravado na outbox, e cada tentativa do worker é um `worker.process` filho dele. `TRACING_CONSOLE_EXPORTER=false` para de imprimir os spans (o `traceId` continua nos logs).

### Como seguir um pedido

Saída real do cenário [`08-erp-falhando-dlq`](http-requests-test/README.md): o ERP falha 3 vezes, o evento vai para a DLQ, é reprocessado e o pedido é faturado. Logs encurtados (sem `pid`, `hostname` e `msg`):

```json
{"level":"info", "timestamp":"2026-12-04T00:37:34.757Z","correlationId":"7d2b8edd-…","traceId":"cf098bed5ea97d25a78f546cd8b01e43","event":"checkout.accepted","orderId":1}
{"level":"info", "timestamp":"2026-12-04T00:37:34.759Z","correlationId":"7d2b8edd-…","traceId":"cf098bed5ea97d25a78f546cd8b01e43","event":"http.request","method":"POST","route":"/checkout","statusCode":202,"durationMs":13.32}
{"level":"warn", "timestamp":"2026-12-04T00:37:35.814Z","component":"worker","orderId":1,"correlationId":"7d2b8edd-…","traceId":"cf098bed5ea97d25a78f546cd8b01e43","event":"worker.retry_scheduled","attempt":1,"errorCode":"ERP_UNAVAILABLE"}
{"level":"warn", "timestamp":"2026-12-04T00:37:36.992Z","component":"worker","orderId":1,"correlationId":"7d2b8edd-…","traceId":"cf098bed5ea97d25a78f546cd8b01e43","event":"worker.retry_scheduled","attempt":2,"errorCode":"ERP_UNAVAILABLE"}
{"level":"error","timestamp":"2026-12-04T00:37:38.163Z","component":"worker","orderId":1,"correlationId":"7d2b8edd-…","traceId":"cf098bed5ea97d25a78f546cd8b01e43","event":"worker.dlq","attempt":3,"errorCode":"ERP_UNAVAILABLE","outboxId":1}
{"level":"info", "timestamp":"2026-12-04T00:37:40.137Z","component":"worker","orderId":1,"correlationId":"7d2b8edd-…","traceId":"cf098bed5ea97d25a78f546cd8b01e43","event":"worker.invoiced","invoiceId":"NF-1","attempt":4}
```

Os spans do mesmo `traceId`, montados a partir do console (duração e atributos principais):

```
POST /checkout                      12,9 ms
└─ checkout.create                   9,7 ms  checkout.result=accepted  order.id=1
   ├─ checkout.reserve_stock         1,0 ms  stock.result=reserved
   ├─ worker.process  134 ms  worker.attempt=1  worker.result=retried   ERROR ERP_UNAVAILABLE
   │  └─ erp.invoice  129 ms  erp.result=error
   ├─ worker.process  176 ms  worker.attempt=2  worker.result=retried   ERROR ERP_UNAVAILABLE
   │  └─ erp.invoice  171 ms  erp.result=error
   ├─ worker.process  167 ms  worker.attempt=3  worker.result=dlq       ERROR ERP_UNAVAILABLE
   │  └─ erp.invoice  163 ms  erp.result=error
   └─ worker.process  506 ms  worker.attempt=4  worker.result=invoiced  (após o reprocessamento)
      └─ erp.invoice  501 ms  erp.result=success  erp.invoice_id=NF-1
```

O caminho de investigação:

1. Comece pelo `orderId` (ou pelo `correlationId` devolvido no header `x-correlation-id`) e filtre os logs: eles mostram cada etapa e o `errorCode`.
2. Pegue o `traceId` de qualquer um desses logs. No SQL, ele é o segundo campo do `outbox.traceparent`.
3. Abra o trace pelo `traceId` para ver onde o tempo foi gasto: com um coletor, seria o Jaeger/Datadog APM; aqui, os spans estão no console.
4. Em `/metrics`, confira se é um caso isolado ou um padrão: `worker_processed_total{result="dlq"}`, `erp_call_duration_seconds_count{result="error"}` e `outbox_events{status="DLQ"}`.

---

## Operação

Consultas em PromQL (Prometheus/Grafana). No Datadog, seriam widgets e monitors sobre as mesmas métricas.

**Dashboard**

| Painel                  | Consulta                                                                                        |
| ----------------------- | ----------------------------------------------------------------------------------------------- |
| Latência p95 por rota   | `histogram_quantile(0.95, sum by (le, route) (rate(http_request_duration_seconds_bucket[5m])))` |
| Taxa de cache hit       | `sum(rate(products_cache_total{result="hit"}[5m])) / sum(rate(products_cache_total[5m]))`       |
| Checkouts por resultado | `sum by (result) (rate(checkout_total[5m]))`                                                    |
| Outbox pendente         | `outbox_events{status="PENDENTE"}`                                                              |
| Eventos na DLQ          | `outbox_events{status="DLQ"}`                                                                   |
| Erros do ERP            | `sum by (result) (rate(erp_call_duration_seconds_count{result!="success"}[5m]))`                |
| Latência p95 do ERP     | `histogram_quantile(0.95, sum by (le) (rate(erp_call_duration_seconds_bucket[5m])))`            |

**Alertas**

| Alerta          | Condição                                    | Severidade | Primeira ação                                                    |
| --------------- | ------------------------------------------- | ---------- | ---------------------------------------------------------------- |
| DLQ com eventos | `outbox_events{status="DLQ"} > 0` por 5 min | Aviso      | Seguir o runbook abaixo                                          |
| Outbox parada   | `outbox_oldest_pending_age_seconds > 300`   | Crítico    | Ver se a API está no ar e procurar `worker.cycle_error` nos logs |

**Runbook: DLQ com eventos**

1. **Achar os pedidos:**
   ```sql
   SELECT order_id, attempts, last_error, correlation_id, traceparent FROM outbox WHERE status = 'DLQ';
   ```
2. **Ver o erro nos logs:** filtrar por `orderId`, `correlationId` ou `traceId` (2º campo do `traceparent`) e conferir o `errorCode` dos `worker.retry_scheduled` / `worker.dlq`.
3. **Verificar o ERP:** com `ERP_UNAVAILABLE`, esperar o ERP voltar. Com `ERP_TIMEOUT`, a nota **pode já ter sido emitida** (o ERP respondeu depois do prazo). Reprocessar é seguro, porque a mesma chave (`orderId`) devolve a mesma nota; a correção definitiva seria a reconciliação com o ERP.
4. **Reprocessar:** voltar o evento para a fila **zerando `outbox.attempts`**. Sem zerar, a primeira nova falha o devolve à DLQ, porque a tentativa 4 já passa do limite de 3. O `orders.attempts` fica como histórico.
   ```sql
   UPDATE outbox SET status = 'PENDENTE', attempts = 0, next_attempt_at = now()
    WHERE status = 'DLQ' AND order_id IN (/* ids do passo 1 */);
   ```
5. **Confirmar:** `GET /orders/{orderId}/status` com `FATURADO`, o log `worker.invoiced` e `outbox_events{status="DLQ"}` de volta a 0.

---

## Testes e cenários de ponta a ponta

`npm test` roda os testes com Vitest contra um Postgres real (banco `TEST_DATABASE_URL`, recriado a cada execução), sem mock de banco:

- **Cache:** MISS → HIT, expiração do TTL, 20 chamadas simultâneas com o cache vazio → 1 ida ao banco, `STALE` com o banco fora e invalidação só após um checkout aceito.
- **Checkout:** 202 com estoque baixado, itens e outbox; 409 e 422 sem gravar nada; rollback de todos os itens quando um falha; validações 400.
- **Idempotência:** mesma chave e mesmo body → mesmo pedido (`Idempotent-Replayed`); body diferente → 422; chave liberada após uma recusa.
- **Concorrência:** 50 compras simultâneas de um produto com estoque 5 → exatamente 5 aceitas e estoque 0; 10 requests com a mesma chave → 1 pedido; pedidos com os mesmos produtos em ordens diferentes sem deadlock.
- **Worker:** ERP ok → `FATURADO`; falha → retry; 3 falhas → DLQ com o pedido `PAGO`; timeout; evento duplicado chama o ERP uma vez; dois workers simultâneos sem duplicar; `SKIP LOCKED` sem bloqueio; shutdown espera o evento em andamento.
- **Status do pedido:** antes e depois do faturamento, 404 e ids inválidos.
- **ERP fake:** mesma chave → mesma nota, taxa de falha, latência, abort e timeout.
- **Observabilidade:** todas as métricas em `/metrics`; hierarquia dos spans do request até o ERP via outbox; `correlationId` e `traceId` nos logs da API e do worker.
- **Contrato:** rotas e schemas de erro no OpenAPI.

Para conferir que os testes provam algo, as proteções foram quebradas de propósito durante o desenvolvimento (SELECT seguido de UPDATE, sem `ON CONFLICT`, sem `SKIP LOCKED`, sem o `traceparent`), e os testes correspondentes falharam (detalhes no PLANO).

Os **cenários de ponta a ponta** em [`http-requests-test/`](http-requests-test/README.md) sobem a API real com o worker, num Postgres próprio, e provam o comportamento fora dos testes: catálogo e cache, idempotência, oversell, trace, DLQ e reprocessamento, timeout do ERP, shutdown gracioso, queda forçada (`kill -9`) sem nota duplicada e banco fora do ar.

---

## Limitações e simplificações

- **Pagamento fora do escopo:** o pedido é criado como `PAGO`, simulando que o webhook do gateway já confirmou. Em produção, o pedido nasceria `AGUARDANDO_PAGAMENTO` e o webhook faria a transição para `PAGO`, gravando a outbox na mesma transação (com reserva de estoque com prazo; ver decisão 6 do DESIGN).
- **Ids inteiros:** `productId` e `orderId` são inteiros sequenciais por se tratar de um app de exemplo. Sem autenticação, dá para consultar o status de qualquer pedido trocando o número. Em produção, seriam UUIDs, que não expõem o volume de pedidos nem permitem adivinhar ids.
- **Idempotência só de checkouts aceitos:** um checkout recusado (409/422) não grava nada e pode ser repetido com a mesma chave.
- **Chave nova, mesmo pedido:** a `Idempotency-Key` não protege contra o mesmo carrinho enviado com outra chave (por exemplo, um refresh que gera chave nova).
- **Cache por instância:** com várias instâncias da API, cada uma teria o seu cache, e a invalidação não chegaria às outras (em produção, Redis). O estoque exibido pode estar até 30 s desatualizado; o checkout é a fonte da verdade.
- **Transação aberta durante a chamada ao ERP:** o worker segura o lock do evento e do pedido enquanto espera o ERP (até 2 s). Aceitável aqui, mas não em produção, onde o consumer chamaria o ERP fora da transação.
- **Worker no mesmo processo da API:** não escala separado da API; em produção, relay da outbox → RabbitMQ → consumer (decisão 8 do DESIGN).
- **Sem circuit breaker, reconciliação com o ERP ou cancelamento:** um pedido na DLQ depende do runbook, e uma nota emitida após um timeout só seria detectada pela reconciliação.
- **Backoff fixo:** o retry usa delay fixo (`WORKER_RETRY_DELAY_MS`), e depois de um erro de ciclo (banco fora) o worker também espera só o intervalo normal (`WORKER_POLL_INTERVAL_MS`, 1 s), gerando um `worker.cycle_error` por segundo. **Melhoria:** backoff exponencial até um limite, voltando ao intervalo normal no primeiro ciclo bem-sucedido.
- **Erro que não vem do ERP trava a outbox:** se um evento falha por outro motivo (pedido não encontrado, banco no `COMMIT`, bug), a transação é desfeita sem contar a tentativa; o evento não vai para a DLQ, volta primeiro a cada ciclo e trava os eventos seguintes. **Melhoria:** gravar a falha numa nova transação (`WORKER_ERROR`, tentativa + 1, retry ou DLQ) e seguir o lote.
- **Spans só no console:** sem coletor (Jaeger, Datadog APM); o `traceId` nos logs permite juntar as peças.
- **`/metrics` sem autenticação:** em produção, ficaria numa porta interna ou atrás de autenticação.

---

## Melhorias conhecidas

Levantadas na revisão crítica (Fase 5 do PLANO), além das que já estão em Limitações e no runbook:

- **Pool do Postgres sem timeouts** (espera infinita com o banco travado ou o pool esgotado) → configurar `connectionTimeoutMillis`, `statement_timeout` e `idle_in_transaction_session_timeout` (maior que o timeout do ERP).
- **Log "Server listening at ..." do Fastify sem `event`** → `mixin` do pino com um `event` padrão.
- **`total_cents` acima do limite do `INTEGER`** gera 500 em vez de 4xx → validar o total antes de gravar (422) ou usar `BIGINT`.

---

## Uso de IA e prompts

O projeto foi feito em fases com a IA (Claude Code): o design veio antes do código, e cada fase começou com perguntas e respostas antes de implementar, seguidas de revisão e testes. As decisões, correções e validações de cada fase estão em [`specs/PLANO.md`](specs/PLANO.md). As conversas exportadas estão em [`prompts/`](prompts/):

- [`fase-1-catalogo.md`](prompts/fase-1-catalogo.md): projeto base, `GET /products` com cache, OpenAPI e formato de erro.
- [`fase-2-checkout.md`](prompts/fase-2-checkout.md): `POST /checkout` com atomic update, idempotência e outbox.
- [`fase-3-worker.md`](prompts/fase-3-worker.md): worker, ERP fake, retry, DLQ e rota de status.
- [`fase-4-observabilidade.md`](prompts/fase-4-observabilidade.md): logs, métricas, traces e cenários de ponta a ponta.
- [`create-agents.md`](prompts/create-agents.md): criação do `AGENTS.md`, as instruções para os agentes de IA.
- `fase-5-revisao.md` (revisão crítica): o export dessa conversa foi esquecido e não foi gerado; os apontamentos e as decisões estão na Fase 5 do PLANO.
- [`fase-6-readme.md`](prompts/fase-6-readme.md) Fase 6 (este README)
