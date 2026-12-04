# AGENTS.md — CaseCellShop

API de loja de capas de celular (desafio TOTVS, Parte 1.B): catálogo com cache (`GET /products`),
checkout assíncrono (`POST /checkout` → 202) e status do pedido (`GET /orders/{orderId}/status`).
Um worker, no mesmo processo da API, envia os pedidos ao ERP fake, com retry e DLQ.
Stack: Node 22 (ESM, `tsx`), TypeScript, Fastify + TypeBox, Postgres 16 com `pg` e SQL puro (sem ORM), Vitest.
Observabilidade: logs pino (JSON), métricas prom-client em `GET /metrics` e traces OpenTelemetry
(exporter de console), com o `traceparent` na outbox ligando request e worker no mesmo trace.

## Leia antes de mudar algo
- `specs/DESIGN.md`: decisões de arquitetura, contrato HTTP e fora do escopo.
- `specs/PLANO.md`: fases, o que já foi feito e mudanças em relação ao DESIGN.md.
  Se o código divergir do DESIGN.md, o PLANO.md registra o motivo.
- `README.md`: visão de uso, checklist da Parte 1.B, runbook da DLQ e limitações.
- `III. Desafio - Senior (Backend).md`: enunciado do desafio e respostas da Parte 1.A.

## Subir o projeto (dentro de `casecellshop/`)
```bash
cp .env.example .env      # .env é lido via --env-file e não vai para o git
docker compose up -d      # só o Postgres; API e worker rodam localmente
npm install
npm run db:migrate && npm run db:seed
npm run dev               # API + worker em http://localhost:3000, Swagger em /docs
```
Antes de concluir: `npm run typecheck && npm run lint && npm test`.

## Regras de negócio obrigatórias (não quebrar)
1. **Baixa de estoque com atomic update:** `UPDATE stock SET available = available - $qty
   WHERE product_id = $id AND available >= $qty`. Nada de SELECT seguido de UPDATE.
   Itens atualizados em ordem crescente de `productId` (evita deadlock).
2. **Pedido e outbox na mesma transação:** pedido, itens, baixa de estoque e linha da `outbox`
   são gravados num único `BEGIN/COMMIT` (`checkout/repository.ts`). Só há COMMIT quando o pedido
   é criado; recusas (409/422) fazem ROLLBACK e não gravam nada.
3. **Cache invalidado depois do COMMIT:** `catalog.invalidate()` só roda após o COMMIT de um pedido
   novo (`onOrderCreated` em `app.ts`). Não invalida em replay nem em recusa.
4. **Worker idempotente:** processar o mesmo evento duas vezes não fatura duas vezes:
   - lê a outbox com `FOR UPDATE SKIP LOCKED`, um evento por transação;
   - trava o pedido (`FOR UPDATE`) e, se não estiver `PAGO`, fecha o evento sem chamar o ERP;
   - `UPDATE orders SET status = 'FATURADO' ... WHERE id = $1 AND status = 'PAGO'`;
   - chama o ERP com `idempotencyKey = orderId` (mesma chave → mesma nota `NF-<orderId>`).
5. **Idempotency-Key:** `INSERT ... ON CONFLICT (idempotency_key) DO NOTHING` é o primeiro passo da
   transação. Mesma chave e mesmo body → mesmo pedido (`Idempotent-Replayed: true`); body diferente
   → 422 `IDEMPOTENCY_KEY_REUSED`. O hash é SHA-256 dos itens ordenados por `productId`.
6. **Trace do pedido:** o checkout grava na `outbox` o `traceparent` do span `checkout.create`
   (na mesma transação), e o worker cria `worker.process` como filho dele. Não gere o traceparent
   fora desse span nem crie o span do worker sem o contexto da outbox.

## Testes
- Precisam do Postgres no ar (`docker compose up -d`). Não há mock de banco.
- Usam o banco de `TEST_DATABASE_URL` (lido do `.env` pelo `vitest.config.ts`), nunca o `DATABASE_URL` de dev.
- **A cada `npm test`, esse banco é APAGADO e recriado** (`tests/global-setup.ts`). O nome precisa
  terminar em `_test`, senão os testes nem rodam.
- Arquivos rodam em sequência (`fileParallelism: false`); integração usa `resetDb()` (TRUNCATE + seed).
- Worker nos testes: `createTestWorker()` + `runOnce()` e ERP controlado por `scriptedErp()` (`tests/helpers.ts`).
- Observabilidade nos testes: `tests/tracing.ts` (setupFile) registra o provider com um
  `InMemorySpanExporter`: use `spanExporter.reset()`, `onlySpan()` e `finishedSpans()`, e
  `flushHooks()` depois do `inject` (o span HTTP termina no `onResponse`). Métricas:
  `createTestMetrics(pool)`, `metricValue()` e `histogramCount()`. Logs: `capturingLoggerOptions()`
  com `buildTestApp(pool, { logger })`.

## Não óbvio
- Pedido nasce `PAGO` (pagamento fora do escopo). Status possíveis: `PAGO → FATURADO`.
- Após 3 falhas no ERP, o evento vai para `DLQ` e o pedido **continua `PAGO`**.
- `attempts`/`last_error` são gravados em `orders` e na `outbox` na mesma transação;
  `last_error` = `"<ERP_TIMEOUT|ERP_UNAVAILABLE>: <mensagem>"` e não aparece na rota de status.
- Mudança de schema = nova migração em `db/migrations/` (00N_*.sql); não edite migrações já commitadas.
- Cache: se o banco falhar com cache vencido, serve a lista antiga com `X-Cache: STALE`.
- Erros sempre no formato `{ error: { code, message, details }, correlationId }` (lance `AppError`).
- Imports com extensão `.js` (ESM). Ids são `INTEGER` identity; valide até `PG_INT_MAX`.
- `ERP_FAILURE_RATE` e `ERP_*_LATENCY_MS` só controlam o ERP fake (cenários de demo).
- Todo log tem `event` (`timestamp` ISO e `level` em texto vêm de `shared/logger.ts`). O
  `request.log` já leva `correlationId` e `traceId`. Logs de sistema (início, parada, erro de ciclo)
  ficam sem `correlationId`. Os logs automáticos do Fastify estão desligados: cada request gera um
  único `http.request`.
- Span HTTP é manual (`shared/http-observability.ts`): o contexto é reativado no `preHandler`
  porque o body é lido fora do contexto do `onRequest`. Sem isso, os spans do handler saem do trace.
  Spans novos usam o `tracer` de `shared/tracing.ts`.
- Métricas: um único registry (`createMetrics()` no `server.ts`), injetado na API e no worker.
  Nunca use o registry global do prom-client. Labels de rota usam o template (`/orders/:orderId/status`),
  nunca a URL com ids.
- `TRACING_CONSOLE_EXPORTER=false` silencia os spans no console (o traceId continua nos logs).
- O runbook da DLQ no `README.md` depende de `outbox.attempts` contar as tentativas até a DLQ
  (o reprocessamento zera esse campo). Ao mudar retry, DLQ, métricas, variáveis de ambiente, rotas
  ou códigos de erro, atualize também o `README.md` (contrato, tabela de variáveis, checklist,
  runbook e "Limitações").
