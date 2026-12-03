# Cenários de ponta a ponta

Testes que sobem a **API real** (com o worker rodando de verdade), enviam as requests, esperam o worker e conferem os resultados (respostas, banco, logs e métricas). Cada verificação aparece com ✅ ou ❌.

São separados do projeto: não alteram nada em `src/`, `tests/` ou `package.json`, não têm dependências (só Node 22+ e Docker) e conversam com a API só por HTTP.

## Como executar

Dentro de `casecellshop/http-requests-test/` (o projeto precisa ter rodado `npm ci` uma vez):

```bash
node cenarios.mjs                 # lista os cenários
node cenarios.mjs 08              # executa um (pelo número ou nome)
node cenarios.mjs 01 02 05        # executa vários
node cenarios.mjs todos           # executa todos (~1 min)
```

## Cenários

| # | Cenário | O que mostra |
|---|---|---|
| 01 | Catálogo com cache | MISS → HIT; o checkout invalida o cache e o estoque novo aparece |
| 02 | Checkout e faturamento | 202 com PAGO na hora; o worker fatura depois (FATURADO, nota `NF-<id>`) |
| 03 | Idempotência | Mesma chave → mesmo pedido (inclusive 10 requests simultâneas); outro body → 422 |
| 04 | Sem oversell | 5 em estoque e 20 compras simultâneas → 5 aceitas, 15 recusadas, estoque 0 |
| 05 | Recusas e erros | 409, 422, 400 e 404 no formato único de erro, sem gravar nada |
| 06 | Evento repetido | Evento de pedido já faturado volta para a fila → ignorado, sem chamar o ERP |
| 07 | Trace | `traceparent` do cliente → HTTP → outbox → worker → ERP, e o traceId nos logs |
| 08 | ERP falhando | 3 tentativas → DLQ (pedido continua PAGO) → reprocessamento → FATURADO |
| 09 | ERP lento | Timeout nas 3 tentativas → DLQ, contado como timeout e não como erro |
| 10 | Shutdown gracioso | Ctrl+C no meio da chamada ao ERP → espera o pedido terminar antes de sair |
| 11 | Queda forçada | `kill -9` no meio da chamada ao ERP → transação desfeita → faturado ao subir de novo, sem nota duplicada |
| 12 | Banco fora do ar | Catálogo STALE, 500 sem detalhes internos, worker vivo, recuperação sozinha |

## O que cada cenário faz

1. Zera o banco (pedidos e outbox apagados, estoque do seed restaurado);
2. Sobe a API no modo do cenário (ERP normal, falhando, lento...);
3. Executa o roteiro, imprimindo cada passo;
4. Encerra a API e imprime as verificações, os logs do pedido e as métricas diferentes de zero.

Exemplo:

```
━━ 09-erp-timeout: ERP lento: timeout e DLQ
   Modo da API: erp-lento (ERP leva 2,5–3 s e o timeout é 2 s; retry a cada 1 s)
   Logs da API: /tmp/casecellshop-cenarios/09-erp-timeout.log

  1. Zera o banco (pedidos, outbox e estoque do seed)
  2. Sobe a API (ERP leva 2,5–3 s e o timeout é 2 s; retry a cada 1 s)
  3. POST /checkout
  4. Espera o evento ir para a DLQ: ok em 7.0 s

  Verificações
  ✅ Logs: retry (1), retry (2), DLQ (3), todos ERP_TIMEOUT
  ✅ Pedido continua PAGO, 3 tentativas, sem nota
  ✅ Outbox: status DLQ
  ✅ Outbox: último erro "ERP_TIMEOUT: sem resposta em 2000 ms"
  ✅ Métrica: 3 chamadas com timeout
  ✅ Métrica: 0 com erro (timeout é contado à parte)
  ✅ Métrica: 1 para a DLQ

  Logs do pedido 1
  16:55:20  info  checkout.accepted                pedido 1
  16:55:20  info  http.request                     POST /checkout → 202
  16:55:23  warn  worker.retry_scheduled           pedido 1  tentativa 1   ERP_TIMEOUT
  16:55:25  warn  worker.retry_scheduled           pedido 1  tentativa 2   ERP_TIMEOUT
  16:55:27  error worker.dlq                       pedido 1  tentativa 3   ERP_TIMEOUT

  Métricas (diferentes de zero)
     1  checkout: aceitos
     2  worker: retries agendados
     1  worker: enviados para a DLQ
     3  ERP: chamadas com timeout
     1  outbox: na DLQ (agora)

  Resultado: 7/7 ✅  (7.6 s)
```

## Logs

Um arquivo por cenário, sobrescrito a cada execução: `/tmp/casecellshop-cenarios/<cenário>.log`. Ele tem os logs JSON da API e os spans do trace, exatamente como a API os imprime. O relatório no terminal já mostra a parte que importa, e o arquivo serve para investigar uma falha.

## Ambiente isolado

| | Cenários | O seu ambiente de dev |
|---|---|---|
| API | porta **3100** | porta 3000 |
| Postgres | container próprio `casecellshop-cenarios-db`, porta **5433** | `docker compose`, porta 5432 |

O container é criado na primeira execução, com as migrações do projeto. O cenário 12 para e liga **só esse container**. Para removê-lo: `node cenarios.mjs limpar`.

Os tempos foram encurtados para os cenários rodarem rápido: ERP de 0,5 s, retry a cada 1 s e cache de 1 s no cenário 12. Os modos ficam em `lib/ambiente.mjs`.

## Organização

```
cenarios.mjs          executor: lista, escolhe e executa os cenários; imprime o resumo
cenarios/NN-nome.mjs  um cenário por arquivo: modo da API, roteiro e verificações
lib/ambiente.mjs      banco isolado (container) e subir/encerrar a API (Ctrl+C, kill -9)
lib/contexto.mjs      o que os cenários usam: requests, esperas, logs, métricas e relatório
```

Para criar um cenário, copie um arquivo de `cenarios/` com o próximo número. Ele aparece na lista sozinho.
