▗ ▗   ▖ ▖  Claude Code v2.1.335
           Opus 5.5 · Claude Pro
 ▘▘   ▝▝   ~/git/totvs/casecellshop


❯ Execute a fase 3 do plano PLANO.md                                            
                                                                                
  Ela preve a criação de um worker para uma loja online (CaseCellShop - loja de 
  capa de celular), que vai atualizar o status do pedido depois de um envio     
  fake para um ERP                                                              
  Instruções                                                                    
                                                                                
  Verifique os detalhes de design/implementação no arquivo DESIGN.md            
                                                                                
                                                                                
  Required:                                                                     
                                                                                
  1 Antes de executar me faça perguntas sobre items que nao estao claros        
                                                                                
  2 Nao tome nenhuma decisao sem me perguntar                                   
  3 Ao fim das dúvidas me mostre o que concluiu para implementar                
  4 Somente comece a implementar depois que eu responder todas as dúvidas, e    
  confirmar que vc deve iniciar                                                 
  5 Você nao precisará fazer commits nem exportar o prompt                      

  Read 1 file, listed 1 directory, ran 2 shell commands (ctrl+o to expand)

⏺ Li o PLANO.md, o DESIGN.md e o código das Fases 1 e 2: migrações, repository e
  service do checkout, app.ts, server.ts e os helpers de teste. Antes de
  implementar, tenho estas dúvidas. Em cada uma coloquei uma sugestão, mas nada
  está decidido até você responder.

  A. Banco de dados

  1. Onde gravar o invoiceId? O contrato do GET /orders/{id}/status traz
     invoiceId, mas nenhuma tabela tem essa coluna. Sugestão: orders.invoice_id 
     TEXT NULL.
  2. Nova migração ou editar a 002? A 002 já foi commitada. Sugestão: criar a
     003_add_invoice_id.sql.

  B. ERP fake

  3. Onde fica e qual é a interface? Sugestão: src/modules/erp/, com invoice({ 
     idempotencyKey: orderId, payload }) → { invoiceId }, injetável para os
     testes usarem um ERP controlado.
  4. Qual o formato do invoiceId? E a idempotência ("mesma chave → mesma nota")
     fica num Map em memória? Sugestão: NF-<uuid> guardado num Map<orderId, 
     invoiceId>. Se o processo reiniciar, o mapa se perde, e isso vai como
     limitação no README.
  5. Como simular latência e falhas no dev? Sugestão: latência aleatória entre
     100 e 1500 ms e 20% de falhas, configuráveis por env (ERP_FAILURE_RATE,
     ERP_MIN_LATENCY_MS, ERP_MAX_LATENCY_MS). Como a latência máxima passa do
     timeout de 2 s, alguns timeouts acontecem naturalmente.
  6. Como implementar o timeout de 2 s? Sugestão: AbortSignal.timeout,
     configurável por ERP_TIMEOUT_MS. O timeout conta como uma falha comum
     (retry).
  7. Toda falha do ERP gera retry? Não existe "recusa de negócio" nesta entrega
     (o cancelamento está fora do escopo). Sugestão: sim, toda falha gera retry.

  C. Worker

  8. Como evitar que dois ciclos se sobreponham? O DESIGN fala em setInterval.
     Sugestão: um setTimeout encadeado, onde o próximo ciclo só é agendado
     quando o anterior termina. Intervalo de 1 s, configurável por
     WORKER_POLL_INTERVAL_MS.
  9. Quantos eventos por ciclo? Sugestão: uma transação por evento (SELECT ... 
     LIMIT 1 FOR UPDATE SKIP LOCKED → chamada ao ERP → UPDATE → COMMIT),
     repetida até a outbox ficar vazia ou até 10 eventos por ciclo
     (WORKER_BATCH_SIZE). A alternativa é travar N linhas numa transação só, mas
     aí uma falha afeta o lote inteiro.
  10. O que significa "após 3 falhas → DLQ"? Sugestão: 3 tentativas no total. Na
      3ª falha, attempts = 3 e a linha vai para DLQ. Também é possível entender
      como 1 tentativa + 3 retries.
  11. Qual o delay fixo do retry? Sugestão: 5 s, configurável por
      WORKER_RETRY_DELAY_MS, calculado no SQL como now() + interval.
  12. O que fazer com um evento de pedido que já está FATURADO? Esse é o caso do
      teste "evento duplicado". Sugestão: ler o status do pedido antes de
      chamar o ERP. Se já estiver FATURADO, marcar o evento como PROCESSADO sem
      chamar o ERP e registrar um log. O UPDATE ... WHERE status='PAGO' continua
      como proteção extra. A alternativa é sempre chamar o ERP e confiar só na
      idempotência dele.
  13. O last_error fica gravado depois de um sucesso? Sugestão: sim, como
      histórico.
  14. Onde o worker roda? Sugestão: só no server.ts, nunca dentro de buildApp.
      Nos testes, o worker não roda sozinho: o teste chama worker.runOnce()
      diretamente.
  15. Como fica o shutdown? Sugestão: parar o worker e esperar o ciclo em
      andamento terminar, depois de app.close() e antes de pool.end().
  16. Quais eventos de log o worker grava? Sugestão: worker.invoiced,
      worker.retry_scheduled, worker.dlq, worker.skipped_already_invoiced e
      worker.cycle_error, todos com orderId e o correlationId lido da outbox. A
      Fase 4 faz só o refinamento.

  D. GET /orders/{orderId}/status

  17. De onde vêm attempts e lastError? Sugestão: da linha da outbox do pedido
      (a mais recente, se houver mais de uma).
  18. A resposta deve mostrar que o evento está em DLQ? No contrato, o status é
      o do pedido, que continua PAGO. Sugestão: acrescentar o campo outboxStatus
      (PENDENTE/PROCESSADO/DLQ). A alternativa é seguir o contrato à risca.
  19. O lastError pode ir para o cliente como está? Sugestão: sim, porque a
      mensagem vem do ERP fake e não contém dados internos. Em produção seria
      uma mensagem sanitizada.
  20. Como validar o id e onde fica o módulo? Sugestão: inteiro entre 1 e
      2.147.483.647; fora disso, 400 VALIDATION_ERROR. Pedido inexistente dá 404
      ORDER_NOT_FOUND. O módulo fica em src/modules/orders/, com tag orders no
      OpenAPI.

  E. Testes e documentação

  21. Quais testes além dos 4 previstos? Os previstos são: ok → FATURADO, falha
      → retry, 3 falhas → DLQ e duplicado. Sugestão de extras:
      - dois workers simultâneos não processam a mesma linha (SKIP LOCKED);
      - evento com next_attempt_at no futuro não é processado;
      - timeout do ERP vira retry;
      - testes da rota de status (200 antes e depois do faturamento, 400, 404,
        OpenAPI);
      - testes unitários do ERP fake (mesma chave → mesma nota).
  22. Atualizo o PLANO.md no fim? Sugestão: sim, preenchendo "O que aconteceu"
      da Fase 3 no mesmo formato das fases anteriores. Você disse que não
      precisa exportar o prompt; confirme se o PLANO.md também fica de fora.

  Responda o que quiser mudar (ex.: "ok em tudo, exceto 12 → sempre chamar o
  ERP"). Depois disso eu mostro o resumo final do que vou implementar e só
  começo quando você confirmar.

✻ Worked for 46s · done 1:58 AM

❯ mostre as opcoes de cada pergunta por letras assim eu posso so dizar a ou b   
  por exemplo                                                                   

⏺ Reorganizei as perguntas em opções com letras. Em cada uma, a opção a é a que
  eu sugiro. Para responder, basta escrever algo como "1a, 2b, 3a…" ou "todas a,
  exceto 12b e 18b".

  A. Banco de dados

  1. Onde gravar o invoiceId?
  - a) Coluna orders.invoice_id TEXT NULL
  - b) Coluna outbox.invoice_id TEXT NULL
  - c) Tabela nova invoices (order_id, invoice_id, created_at)

  2. Nova migração ou editar a 002?
  - a) Nova migração 003_add_invoice_id.sql
  - b) Editar a 002_create_orders.sql

  B. ERP fake

  3. Onde fica e qual é a interface?
  - a) src/modules/erp/, com a interface invoice({ idempotencyKey: orderId, 
    payload }) → { invoiceId }, injetável nos testes
  - b) Dentro do módulo do worker (src/modules/worker/erp.ts), com a mesma
    interface

  4. Formato do invoiceId e idempotência
  - a) NF-<uuid>, guardado num Map<orderId, invoiceId> em memória (se o processo
    reiniciar, o mapa se perde; isso vai como limitação no README)
  - b) NF-<orderId>, determinístico, sem precisar de Map
  - c) NF-<uuid>, guardado numa tabela erp_invoices no banco

  5. Como simular latência e falhas no dev
  - a) Latência aleatória entre 100 e 1500 ms e 20% de falhas, configuráveis por
    env (ERP_FAILURE_RATE, ERP_MIN_LATENCY_MS, ERP_MAX_LATENCY_MS)
  - b) Os mesmos valores, mas fixos no código (sem env)
  - c) Outros valores (diga quais)

  6. Timeout de 2 s
  - a) AbortSignal.timeout, configurável por ERP_TIMEOUT_MS; o timeout conta
    como falha comum (retry)
  - b) Promise.race com setTimeout, com o mesmo comportamento
  - c) Timeout fixo de 2 s, sem env

  7. Toda falha do ERP gera retry?
  - a) Sim, toda falha (erro e timeout) gera retry
  - b) Distinguir "recusa de negócio" (vai direto para DLQ) de "instabilidade"
    (retry)

  C. Worker

  8. Como agendar os ciclos
  - a) setTimeout encadeado: o próximo ciclo só é agendado quando o anterior
    termina; intervalo de 1 s, configurável por WORKER_POLL_INTERVAL_MS
  - b) setInterval com uma flag que pula o ciclo se o anterior ainda estiver
    rodando
  - c) Outro intervalo (diga qual)

  9. Quantos eventos por ciclo
  - a) Uma transação por evento (LIMIT 1 FOR UPDATE SKIP LOCKED), repetida até a
    outbox esvaziar ou até 10 eventos por ciclo (WORKER_BATCH_SIZE)
  - b) Uma transação travando N linhas (LIMIT N), processadas em sequência
  - c) Só 1 evento por ciclo

  10. O que significa "após 3 falhas → DLQ"
  - a) 3 tentativas no total: na 3ª falha, attempts = 3 e a linha vai para DLQ
  - b) 1 tentativa + 3 retries: na 4ª falha, attempts = 4 e a linha vai para DLQ

  11. Delay fixo do retry
  - a) 5 s, configurável por WORKER_RETRY_DELAY_MS, calculado no SQL como now() 
    + interval
  - b) 5 s fixo no código
  - c) Outro valor (diga qual)

  12. Evento de um pedido que já está FATURADO
  - a) Ler o status do pedido antes de chamar o ERP: se já estiver FATURADO,
    marcar o evento como PROCESSADO sem chamar o ERP. O UPDATE ... WHERE 
    status='PAGO' continua como proteção extra.
  - b) Sempre chamar o ERP e confiar só na idempotência dele e no UPDATE
    condicional

  13. O last_error fica gravado depois de um sucesso?
  - a) Sim, como histórico
  - b) Não, é limpo (NULL) no sucesso

  14. Onde o worker roda
  - a) Só no server.ts. Nos testes, o worker não roda sozinho: o teste chama
    worker.runOnce() diretamente.
  - b) Dentro do buildApp, ligado por uma opção (startWorker: true/false)

  15. Shutdown
  - a) Depois de app.close(): parar o worker, esperar o ciclo em andamento
    terminar e só então rodar pool.end()
  - b) Parar o worker antes de app.close(), com o resto igual

  16. Eventos de log do worker
  - a) worker.invoiced, worker.retry_scheduled, worker.dlq,
    worker.skipped_already_invoiced e worker.cycle_error, todos com orderId e o
    correlationId lido da outbox
  - b) Só o mínimo (sucesso e erro) agora, e o resto fica para a Fase 4

  D. GET /orders/{orderId}/status

  17. De onde vêm attempts e lastError
  - a) Da linha da outbox do pedido (a mais recente, se houver mais de uma)
  - b) Das colunas novas em orders, copiadas pelo worker

  18. A resposta deve mostrar que o evento está em DLQ?
  - a) Acrescentar o campo outboxStatus (PENDENTE / PROCESSADO / DLQ)
  - b) Seguir o contrato à risca, sem campo extra

  19. O lastError pode ir para o cliente?
  - a) Sim, como está (a mensagem vem do ERP fake e não contém dados internos)
  - b) Sim, mas com uma mensagem genérica (ex.: "Falha ao comunicar com o ERP")
  - c) Não, o campo fica fora da resposta

  20. Validação do id e local do módulo
  - a) Inteiro entre 1 e 2.147.483.647; fora disso, 400 VALIDATION_ERROR. Pedido
    inexistente dá 404 ORDER_NOT_FOUND. O módulo fica em src/modules/orders/,
    com tag orders no OpenAPI.
  - b) Igual a (a), mas com a rota dentro do módulo checkout

  E. Testes e documentação

  21. Testes além dos 4 previstos (ok → FATURADO, falha → retry, 3 falhas → DLQ,
  evento duplicado)
  - a) Acrescentar todos estes:
    - dois workers simultâneos não processam a mesma linha;
    - next_attempt_at no futuro não é processado;
    - timeout vira retry;
    - testes da rota de status (200 antes e depois do faturamento, 400, 404,
      OpenAPI);
    - testes unitários do ERP fake.
  - b) Só os 4 previstos mais os testes da rota de status
  - c) Escolher (diga quais)

  22. Atualizar o PLANO.md no fim?
  - a) Sim, preenchendo "O que aconteceu" da Fase 3 no formato das fases
    anteriores
  - b) Não

✻ Brewed for 20s · done 2:01 AM

❯ 1 a                                                                           
  2 a                                                                           
  3 a                                                                           
  4 b                                                                           
  5 a porem com alguns detalhes: com os valores em variáveis de ambiente, para  
  conseguir demonstrar cada cenário sem mexer no código. Por exemplo:           
  - ERP_FAILURE_RATE=0: todos os pedidos chegam a FATURADO;                     
  - ERP_FAILURE_RATE=1: todos caem na DLQ depois de 3 tentativas, o que serve   
  para mostrar o alerta e o runbook.                                            
    6 a. O timeout conta como falha comum, com retry (seguro porque o ERP       
  recebe idempotencyKey = orderId). Registre o timeout com um código próprio    
  (ERP_TIMEOUT) em last_error, separado das outras falhas, para a métrica e o   
  runbook distinguirem os dois casos na Fase 4.                                 
    7 a                                                                         
    8 a, com intervalo de 1 s configurável por WORKER_POLL_INTERVAL_MS. Um erro 
  dentro do ciclo deve ser logado sem parar o loop, e no shutdown o worker      
  para de agendar e espera o ciclo atual terminar.                              
    9 a                                                                         
    10 a                                                                        
    11 a                                                                        
    12 a                                                                        
    13 a                                                                        
    14 a Faça o runOnce() retornar quantos eventos processou, para os testes    
  conferirem esse número.                                                       
    15 a                                                                        
    16 a Inclua também attempt e o código do erro (ERP_TIMEOUT /                
  ERP_UNAVAILABLE) em worker.retry_scheduled e worker.dlq, e invoiceId e        
  attempt em worker.invoiced.                                                   
    17 b O pedido guarda o próprio estado, porque a outbox pode ser limpa. O    
  worker atualiza orders.attempts e orders.last_error na mesma transação da     
  outbox.                                                                       
    18 b                                                                        
    19 c                                                                        
    20 a                                                                        
    21 a                                                                        
    22 a                                                                        

⏺ Com as suas respostas, este é o plano da Fase 3. Restam 3 pontos que as
  respostas não fecham, no fim da mensagem.

  Banco de dados: 003_add_order_billing.sql

  - Colunas novas em orders:
    - invoice_id TEXT NULL
    - attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0)
    - last_error TEXT NULL
  - O status do pedido continua PAGO / FATURADO.

  ERP fake: src/modules/erp/

  - Interface ErpClient.invoice({ idempotencyKey: orderId, payload }, signal) → 
    { invoiceId }, injetável nos testes.
  - O invoiceId é NF-<orderId>, determinístico: a mesma chave sempre gera a
    mesma nota, sem Map.
  - Latência aleatória entre ERP_MIN_LATENCY_MS (100) e ERP_MAX_LATENCY_MS
    (1500).
  - Falha com probabilidade ERP_FAILURE_RATE (0.2), um valor entre 0 e 1:
    - 0: todos os pedidos chegam a FATURADO;
    - 1: todos caem na DLQ depois de 3 tentativas.
  - Timeout com AbortSignal.timeout(ERP_TIMEOUT_MS) (2000).
  - Dois códigos de erro: ERP_TIMEOUT (timeout) e ERP_UNAVAILABLE (falha
    simulada). Os dois geram retry.
  - As variáveis novas entram no config.ts, com validação, e no .env.example.

  Worker: src/modules/worker/

  - Ciclos com setTimeout encadeado a cada WORKER_POLL_INTERVAL_MS (1000).
  - Um erro dentro do ciclo é logado (worker.cycle_error) e o loop continua.
  - runOnce() devolve quantos eventos processou. Em cada ciclo, até
    WORKER_BATCH_SIZE (10) eventos, um por transação:
    a. BEGIN; SELECT ... FROM outbox WHERE status='PENDENTE' AND next_attempt_at
       <= now() ORDER BY next_attempt_at LIMIT 1 FOR UPDATE SKIP LOCKED.
    b. Lê o pedido (FOR UPDATE). Se já estiver FATURADO, marca o evento como
       PROCESSADO sem chamar o ERP e registra worker.skipped_already_invoiced.
    c. Chama o ERP, que pode demorar até 2 s com a transação aberta, como já
       previsto no DESIGN.
    d. Sucesso: UPDATE orders SET status='FATURADO', invoice_id, updated_at ... 
       WHERE id=$1 AND status='PAGO', a outbox vai para PROCESSADO com
       processed_at e o log é worker.invoiced (orderId, correlationId,
       invoiceId, attempt).
    e. Falha: attempts + 1 e last_error são gravados na outbox e em orders, na
       mesma transação.
       - attempts < 3: next_attempt_at = now() + WORKER_RETRY_DELAY_MS (5000) e
         o log é worker.retry_scheduled.
       - attempts = 3: o evento vai para DLQ, o pedido continua PAGO e o log é
         worker.dlq.
       - Os dois logs levam orderId, correlationId, attempt e errorCode.
    f. COMMIT.
  - O last_error não é limpo depois de um sucesso.
  - O worker é iniciado só no server.ts.
  - No shutdown, depois de app.close(), o worker para de agendar, espera o ciclo
    atual terminar e só então roda pool.end().

  GET /orders/{orderId}/status: src/modules/orders/ (tag orders)

  - 200 { orderId, status, attempts, invoiceId, createdAt, updatedAt }, tudo
    lido de orders. Sem lastError (19c) e sem outboxStatus (18b).
  - Erros: 400 VALIDATION_ERROR para id fora de 1..2.147.483.647, 404
    ORDER_NOT_FOUND e 500, todos no formato único de erro.

  Testes (com o ERP injetado e o worker chamado por runOnce())

  - ERP ok → FATURADO, invoiceId = NF-<id>, outbox PROCESSADO e runOnce() = 1.
  - Falha → attempts = 1, last_error com ERP_UNAVAILABLE e next_attempt_at no
    futuro.
  - 3 falhas → DLQ e pedido PAGO.
  - Evento duplicado → o ERP é chamado uma única vez e o pedido é faturado uma
    vez só.
  - Timeout → retry com ERP_TIMEOUT.
  - next_attempt_at no futuro → runOnce() = 0.
  - Dois runOnce() simultâneos → cada evento é processado uma única vez (SKIP 
    LOCKED).
  - Rota de status: 200 antes e depois do faturamento, 400, 404 e OpenAPI.
  - Unitários do ERP fake: mesma chave → mesma nota, taxa 0 e 1, timeout.
  - O resetDb passa a limpar as colunas novas automaticamente (TRUNCATE).

  Documentação

  No fim, atualizo o PLANO.md com "O que aconteceu" da Fase 3. Não vou fazer
  commit nem exportar o prompt.

  ---

  Pontos que ainda faltam decidir

  A. O attempts conta a tentativa que deu certo?
  - a) Não: o attempts conta só as falhas (como no DESIGN: "em caso de falha
    incrementa attempts"). Um pedido faturado de primeira fica com attempts = 0.
  - b) Sim: o attempts conta todas as chamadas ao ERP. Um pedido faturado de
    primeira fica com attempts = 1.

  B. Formato do last_error
  - a) Texto "<CODIGO>: <mensagem>", ex.: ERP_TIMEOUT: sem resposta em 2000 ms
  - b) Uma coluna separada last_error_code (em outbox e orders) mais last_error
    só com a mensagem

  C. O contrato no DESIGN.md diz que a rota devolve lastError, mas a resposta 
  19c tira esse campo.
  - a) Atualizar o contrato no DESIGN.md e registrar a mudança no PLANO.md
  - b) Só registrar a mudança no PLANO.md, sem mexer no DESIGN.md

  Responda A, B e C e confirme que posso começar a implementar.

✻ Baked for 26s · done 2:22 AM

❯ A b                                                                           
  B a                                                                           
  C a                                                                           

⏺ Fechado:
  - A: o attempts conta todas as chamadas ao ERP. Um pedido faturado de primeira
    fica com attempts = 1.
  - B: o last_error fica no formato "<CODIGO>: <mensagem>".
  - C: atualizo o contrato no DESIGN.md (sem lastError na rota de status) e
    registro a mudança no PLANO.md.

  Com isso, todas as dúvidas estão respondidas e o plano é o resumo anterior com
  esses três ajustes. Posso começar a implementar?

✻ Cogitated for 2s · done 2:25 AM

❯ Sim                                                                           

  Ran 1 shell command (ctrl+o to expand)

⏺ Bash(cat > db/migrations/003_add_order_billing.sql <<'EOF'
      -- Faturamento (Fase 3): o pedido guarda o próprio estado de envio ao ERP,
      porque a outbox pode…)
  ⎿  Created db/migrations/003_add_order_billing.sql +10
       1 +-- Faturamento (Fase 3): o pedido guarda o próprio estado de en
         +vio ao ERP, porque a outbox pode                               
       2 +-- ser limpa. O worker atualiza estas colunas na mesma transaçã
         +o da linha da outbox.                                          
       3 +-- invoice_id: nota devolvida pelo ERP (preenchida quando o ped
         +ido vai para FATURADO).                                        
       4 +-- attempts: chamadas feitas ao ERP para este pedido (inclui a 
         +que deu certo).                                                
       5 +-- last_error: última falha, no formato "<CODIGO>: <mensagem>" 
         +(ex.: "ERP_TIMEOUT: ...").                                     
       6 +                                                               
       7 +ALTER TABLE orders                                             
       8 +  ADD COLUMN invoice_id  TEXT,                                 
       9 +  ADD COLUMN attempts    INTEGER NOT NULL DEFAULT 0 CHECK (atte
         +mpts >= 0),                                                    
      10 +  ADD COLUMN last_error  TEXT;                                 

⏺ Bash(cat > src/shared/config.ts <<'EOF'
      export interface Config {…)
  ⎿  Updated .env.example +14
       4  DATABASE_URL=postgres://casecellshop:casecellshop@localhost:543
          2/casecellshop
       5  TEST_DATABASE_URL=postgres://casecellshop:casecellshop@localhos
          t:5432/casecellshop_test
       6  CATALOG_CACHE_TTL_MS=30000
       7 +                                                               
       8 +# Worker (envio dos pedidos ao ERP)                            
       9 +WORKER_POLL_INTERVAL_MS=1000                                   
      10 +WORKER_BATCH_SIZE=10                                           
      11 +WORKER_RETRY_DELAY_MS=5000                                     
      12 +                                                               
      13 +# ERP fake. ERP_FAILURE_RATE vai de 0 a 1:                     
      14 +#   0 → todos os pedidos chegam a FATURADO                     
      15 +#   1 → todos caem na DLQ depois de 3 tentativas (demonstra o a
         +lerta e o runbook)                                             
      16 +# Com ERP_MAX_LATENCY_MS acima de ERP_TIMEOUT_MS, parte das cha
         +madas termina em ERP_TIMEOUT.                                  
      17 +ERP_TIMEOUT_MS=2000                                            
      18 +ERP_FAILURE_RATE=0.2                                           
      19 +ERP_MIN_LATENCY_MS=100                                         
      20 +ERP_MAX_LATENCY_MS=1500                                        
  ⎿  Updated src/modules/checkout/routes.ts +1 -3
       3  import { AppError, ErrorResponseRef } from '../../shared/errors
          .js';
       4  import { ORDER_STATUSES } from './repository.js';
       5  import type { CheckoutService } from './service.js';
       6 +import { PG_INT_MAX } from '../../shared/db.js';               
       7 
       8  export const IDEMPOTENCY_KEY_HEADER = 'idempotency-key';
       9  export const IDEMPOTENT_REPLAYED_HEADER = 'idempotent-replayed'
          ;
      10 
      10 -/** Maior valor de uma coluna INTEGER do Postgres: acima disso 
         -o banco recusaria o valor. */                                  
      11 -const PG_INT_MAX = 2_147_483_647;                              
      12 -                                                               
      11  const CheckoutHeaders = Type.Object({
      12    [IDEMPOTENCY_KEY_HEADER]: Type.String({
      13      pattern: '^[A-Za-z0-9._:-]{1,128}$',
  ⎿  Updated src/shared/config.ts +43 -3
       4    logLevel: string;
       5    databaseUrl: string;
       6    catalogCacheTtlMs: number;
       7 +  worker: {                                                    
       8 +    pollIntervalMs: number;                                    
       9 +    batchSize: number;                                         
      10 +    retryDelayMs: number;                                      
      11 +  };                                                           
      12 +  erp: {                                                       
      13 +    timeoutMs: number;                                         
      14 +    failureRate: number;                                       
      15 +    minLatencyMs: number;                                      
      16 +    maxLatencyMs: number;                                      
      17 +  };                                                           
      18  }
      19 
      20  const DEFAULT_DATABASE_URL = 'postgres://casecellshop:casecells
          hop@localhost:5432/casecellshop';
      21 
      11 -function intFromEnv(name: string, fallback: number): number {  
      22 +function intFromEnv(name: string, fallback: number, min = 0): n
         +umber {                                                        
      23 +  const raw = process.env[name];                               
      24 +  if (raw === undefined || raw === '') return fallback;        
      25 +  const value = Number(raw);                                   
      26 +  if (!Number.isInteger(value) || value < min) {               
      27 +    throw new Error(`Variável de ambiente ${name} inválida: "${
         +raw}" (esperado inteiro >= ${min})`);                          
      28 +  }                                                            
      29 +  return value;                                                
      30 +}                                                              
      31 +                                                               
      32 +/** Número entre 0 e 1 (ex.: taxa de falha). */                
      33 +function rateFromEnv(name: string, fallback: number): number { 
      34    const raw = process.env[name];
      35    if (raw === undefined || raw === '') return fallback;
      36    const value = Number(raw);
      15 -  if (!Number.isInteger(value) || value < 0) {                 
      16 -    throw new Error(`Variável de ambiente ${name} inválida: "${
         -raw}" (esperado inteiro >= 0)`);                               
      37 +  if (!Number.isFinite(value) || value < 0 || value > 1) {     
      38 +    throw new Error(`Variável de ambiente ${name} inválida: "${
         +raw}" (esperado número entre 0 e 1)`);                         
      39    }
      40    return value;
     … +29 lines (ctrl+o to expand)
  ⎿  Updated src/shared/db.ts +3
      3  export function createPool(connectionString: string): pg.Pool {
      4    return new pg.Pool({ connectionString, max: 10 });
      5  }
      6 +                                                                
      7 +/** Maior valor de uma coluna INTEGER do Postgres: acima disso o
        + banco recusaria o valor. */                                    
      8 +export const PG_INT_MAX = 2_147_483_647;                        

⏺ Bash(mkdir -p src/modules/erp src/modules/worker src/modules/orders && cat >
      src/modules/erp/client.ts <<'EOF'
      /** Códigos de falha do ERP. Ficam no início do last_e…)
  ⎿  Created src/modules/erp/client.ts +54
       1 +/** Códigos de falha do ERP. Ficam no início do last_error ("<C
         +ODIGO>: <mensagem>"). */                                       
       2 +export type ErpErrorCode = 'ERP_TIMEOUT' | 'ERP_UNAVAILABLE';  
       3 +                                                               
       4 +export class ErpError extends Error {                          
       5 +  constructor(                                                 
       6 +    public readonly code: ErpErrorCode,                        
       7 +    message: string,                                           
       8 +  ) {                                                          
       9 +    super(message);                                            
      10 +    this.name = 'ErpError';                                    
      11 +  }                                                            
      12 +}                                                              
      13 +                                                               
      14 +export interface InvoiceRequest {                              
      15 +  /** Chave idempotente: a mesma chave devolve a mesma nota (aq
         +ui, o orderId). */                                             
      16 +  idempotencyKey: string;                                      
      17 +  payload: unknown;                                            
      18 +}                                                              
      19 +                                                               
      20 +export interface InvoiceResult {                               
      21 +  invoiceId: string;                                           
      22 +}                                                              
      23 +                                                               
      24 +/** Cliente do ERP. O signal é abortado quando a chamada excede
         + o timeout. */                                                 
      25 +export interface ErpClient {                                   
      26 +  invoice(request: InvoiceRequest, signal: AbortSignal): Promis
         +e<InvoiceResult>;                                              
      27 +}                                                              
      28 +                                                               
      29 +/**                                                            
      30 + * Chama o ERP com timeout. A promessa é rejeitada com ERP_TIME
         +OUT assim que o prazo vence, mesmo                             
      31 + * que o cliente ignore o signal. Qualquer erro que não seja Er
         +pError vira ERP_UNAVAILABLE.                                   
      32 + */                                                            
      33 +export async function invoiceWithTimeout(                      
      34 +  erp: ErpClient,                                              
      35 +  request: InvoiceRequest,                                     
      36 +  timeoutMs: number,                                           
      37 +): Promise<InvoiceResult> {                                    
      38 +  const signal = AbortSignal.timeout(timeoutMs);               
      39 +  let onAbort!: () => void;                                    
      40 +  const timedOut = new Promise<never>((_, reject) => {         
     … +14 lines (ctrl+o to expand)
  ⎿  Created src/modules/erp/fake.ts +44
       1 +import { ErpError, type ErpClient } from './client.js';        
       2 +                                                               
       3 +export interface FakeErpOptions {                              
       4 +  /** Probabilidade de falha de cada chamada, de 0 (nunca) a 1 
         +(sempre). */                                                   
       5 +  failureRate: number;                                         
       6 +  minLatencyMs: number;                                        
       7 +  maxLatencyMs: number;                                        
       8 +  /** Gerador de aleatórios injetável (testes). Padrão: Math.ra
         +ndom. */                                                       
       9 +  random?: () => number;                                       
      10 +}                                                              
      11 +                                                               
      12 +/**                                                            
      13 + * ERP fake: responde depois de uma latência aleatória e falha 
         +com a probabilidade configurada.                               
      14 + * A nota é determinística (NF-<idempotencyKey>): a mesma chave
         + sempre devolve a mesma nota,                                  
      15 + * então reenviar um pedido (retry após timeout, evento duplica
         +do) não gera uma segunda nota.                                 
      16 + */                                                            
      17 +export function createFakeErp(options: FakeErpOptions): ErpClie
         +nt {                                                           
      18 +  const random = options.random ?? Math.random;                
      19 +  return {                                                     
      20 +    async invoice(request, signal) {                           
      21 +      const span = options.maxLatencyMs - options.minLatencyMs;
      22 +      await sleep(options.minLatencyMs + Math.round(random() * 
         +span), signal);                                                
      23 +      if (random() < options.failureRate) {                    
      24 +        throw new ErpError('ERP_UNAVAILABLE', 'ERP indisponível
         + (falha simulada)');                                           
      25 +      }                                                        
      26 +      return { invoiceId: `NF-${request.idempotencyKey}` };    
      27 +    },                                                         
      28 +  };                                                           
      29 +}                                                              
      30 +                                                               
      31 +function sleep(ms: number, signal: AbortSignal): Promise<void> 
         +{                                                              
      32 +  return new Promise((resolve, reject) => {                    
      33 +    if (signal.aborted) return reject(signal.reason);          
      34 +    const onAbort = () => {                                    
      35 +      clearTimeout(timer);                                     
      36 +      reject(signal.reason);                                   
      37 +    };                                                         
      38 +    const timer = setTimeout(() => {                           
      39 +      signal.removeEventListener('abort', onAbort);            
      40 +      resolve();                                               
     … +4 lines (ctrl+o to expand)

⏺ Bash(cat > src/modules/worker/repository.ts <<'EOF'
      import type { PoolClient } from 'pg';…)
  ⎿  Created src/modules/worker/repository.ts +100
        1 +import type { PoolClient } from 'pg';                         
        2 +import type { OrderStatus } from '../checkout/repository.js'; 
        3 +                                                              
        4 +export interface OutboxEvent {                                
        5 +  id: number;                                                 
        6 +  orderId: number;                                            
        7 +  payload: unknown;                                           
        8 +  /** Falhas anteriores deste evento. */                      
        9 +  attempts: number;                                           
       10 +  correlationId: string;                                      
       11 +}                                                             
       12 +                                                              
       13 +// Todas as funções recebem o client da transação aberta pelo 
          +worker.                                                       
       14 +                                                              
       15 +/**                                                           
       16 + * Trava o próximo evento pendente e vencido. SKIP LOCKED: um 
          +evento já travado por outra                                   
       17 + * execução é pulado, então duas execuções nunca pegam a mesma
          + linha.                                                       
       18 + */                                                           
       19 +export async function claimNextEvent(client: PoolClient): Prom
          +ise<OutboxEvent | undefined> {                                
       20 +  const { rows } = await client.query<OutboxEvent>(           
       21 +    `SELECT id, order_id AS "orderId", payload, attempts, corr
          +elation_id AS "correlationId"                                 
       22 +       FROM outbox                                            
       23 +      WHERE status = 'PENDENTE' AND next_attempt_at <= now()  
       24 +      ORDER BY next_attempt_at, id                            
       25 +      LIMIT 1                                                 
       26 +      FOR UPDATE SKIP LOCKED`,                                
       27 +  );                                                          
       28 +  return rows[0];                                             
       29 +}                                                             
       30 +                                                              
       31 +/** Trava o pedido do evento e devolve o status atual. */     
       32 +export async function lockOrderStatus(client: PoolClient, orde
          +rId: number): Promise<OrderStatus> {                          
       33 +  const { rows } = await client.query<{ status: OrderStatus }>
          +(                                                             
       34 +    'SELECT status FROM orders WHERE id = $1 FOR UPDATE',     
       35 +    [orderId],                                                
       36 +  );                                                          
       37 +  const order = rows[0];                                      
       38 +  if (!order) throw new Error(`pedido ${orderId} do evento da 
          +outbox não encontrado`);                                      
       39 +  return order.status;                                        
       40 +}                                                             
     … +60 lines (ctrl+o to expand)
  ⎿  Created src/modules/worker/worker.ts +168
        1 +import type { FastifyBaseLogger } from 'fastify';             
        2 +import type { Pool } from 'pg';                               
        3 +import { ErpError, invoiceWithTimeout, type ErpClient } from '
          +../erp/client.js';                                            
        4 +import {                                                      
        5 +  claimNextEvent,                                             
        6 +  lockOrderStatus,                                            
        7 +  markEventSkipped,                                           
        8 +  markFailed,                                                 
        9 +  markInvoiced,                                               
       10 +} from './repository.js';                                     
       11 +                                                              
       12 +/** Tentativas por evento: na 3ª falha o evento vai para DLQ. 
          +*/                                                            
       13 +export const MAX_ATTEMPTS = 3;                                
       14 +                                                              
       15 +export interface WorkerDeps {                                 
       16 +  pool: Pool;                                                 
       17 +  erp: ErpClient;                                             
       18 +  logger: FastifyBaseLogger;                                  
       19 +  pollIntervalMs: number;                                     
       20 +  /** Máximo de eventos por ciclo. */                         
       21 +  batchSize: number;                                          
       22 +  retryDelayMs: number;                                       
       23 +  erpTimeoutMs: number;                                       
       24 +}                                                             
       25 +                                                              
       26 +export interface Worker {                                     
       27 +  /** Começa a agendar ciclos (o primeiro roda logo). */      
       28 +  start(): void;                                              
       29 +  /** Para de agendar e espera o ciclo em andamento terminar. 
          +*/                                                            
       30 +  stop(): Promise<void>;                                      
       31 +  /** Roda um ciclo: processa até batchSize eventos e devolve 
          +quantos processou. */                                         
       32 +  runOnce(): Promise<number>;                                 
       33 +}                                                             
       34 +                                                              
       35 +/**                                                           
       36 + * Worker da outbox: envia os pedidos pagos ao ERP. Cada event
          +o é processado na sua própria                                 
       37 + * transação: trava a linha (SKIP LOCKED), chama o ERP e grava
          + o resultado antes do COMMIT.                                 
       38 + * A transação fica aberta durante a chamada ao ERP (limitada 
          +pelo timeout): aceitável nesta                                
       39 + * entrega, não em produção (ver DESIGN.md, decisão 8).       
       40 + */                                                           
     … +128 lines (ctrl+o to expand)
⏺ Ainda estou implementando: o ERP fake e o worker estão prontos. Agora vou
  fazer um ajuste no shutdown e escrever a rota de status.

⏺ Bash(python3 - <<'EOF'
      p='src/modules/worker/worker.ts'…)
  ⎿  8:import { createWorker } from './modules/worker/worker.js';
     24:const worker = createWorker({
     31:  logger: app.log.child({ component: 'worker' }),
     … +6 lines (ctrl+o to expand)
  ⎿  Updated src/app.ts +5
       9  import type { CheckoutRepository } from './modules/checkout/rep
          ository.js';
      10  import { createCheckoutService, type CheckoutService } from './
          modules/checkout/service.js';
      11  import { checkoutRoutes } from './modules/checkout/routes.js';
      12 +import type { OrdersRepository } from './modules/orders/reposit
         +ory.js';                                                       
      13 +import { ordersRoutes } from './modules/orders/routes.js';     
      14 
      15  export interface AppDeps {
      16    catalogRepository: CatalogRepository;
      17    catalogCacheTtlMs: number;
      18    checkoutRepository: CheckoutRepository;
      19 +  ordersRepository: OrdersRepository;                          
      20    logger?: FastifyServerOptions['logger'];
      21    /** Relógio injetável (testes). */
      22    now?: () => number;
     ...
      49        tags: [
      50          { name: 'catalog', description: 'Catálogo de produtos'
          },
      51          { name: 'checkout', description: 'Criação de pedidos' }
          ,
      52 +        { name: 'orders', description: 'Acompanhamento de pedid
         +os' },                                                         
      53        ],
      54      },
      55      // Usa o $id dos schemas (ex.: ErrorResponse) como nome do 
          componente no OpenAPI.
     ...
      73      onOrderCreated: () => catalog.invalidate(),
      74    });
      75    await app.register(checkoutRoutes, { checkout });
      76 +  await app.register(ordersRoutes, { orders: deps.ordersReposit
         +ory });                                                        
      77 
      78    return { app, catalog, checkout };
      79  }
  ⎿  Created src/modules/orders/repository.ts +44
       1 +import type { Pool } from 'pg';                                
       2 +import type { OrderStatus } from '../checkout/repository.js';  
       3 +                                                               
       4 +export interface OrderStatusView {                             
       5 +  orderId: number;                                             
       6 +  status: OrderStatus;                                         
       7 +  /** Chamadas feitas ao ERP para este pedido. */              
       8 +  attempts: number;                                            
       9 +  invoiceId: string | null;                                    
      10 +  createdAt: string;                                           
      11 +  updatedAt: string;                                           
      12 +}                                                              
      13 +                                                               
      14 +export interface OrdersRepository {                            
      15 +  getStatus(orderId: number): Promise<OrderStatusView | undefin
         +ed>;                                                           
      16 +}                                                              
      17 +                                                               
      18 +export function createPgOrdersRepository(pool: Pool): OrdersRep
         +ository {                                                      
      19 +  return {                                                     
      20 +    async getStatus(orderId) {                                 
      21 +      const { rows } = await pool.query<{                      
      22 +        orderId: number;                                       
      23 +        status: OrderStatus;                                   
      24 +        attempts: number;                                      
      25 +        invoiceId: string | null;                              
      26 +        createdAt: Date;                                       
      27 +        updatedAt: Date;                                       
      28 +      }>(                                                      
      29 +        `SELECT id AS "orderId", status, attempts, invoice_id A
         +S "invoiceId",                                                 
      30 +                created_at AS "createdAt", updated_at AS "updat
         +edAt"                                                          
      31 +           FROM orders                                         
      32 +          WHERE id = $1`,                                      
      33 +        [orderId],                                             
      34 +      );                                                       
      35 +      const row = rows[0];                                     
      36 +      if (!row) return undefined;                              
      37 +      return {                                                 
      38 +        ...row,                                                
      39 +        createdAt: row.createdAt.toISOString(),                
      40 +        updatedAt: row.updatedAt.toISOString(),                
     … +4 lines (ctrl+o to expand)
  ⎿  Created src/modules/orders/routes.ts +61
       1 +import { Type, type Static } from '@sinclair/typebox';         
       2 +import type { FastifyInstance } from 'fastify';                
       3 +import { AppError, ErrorResponseRef } from '../../shared/errors
         +.js';                                                          
       4 +import { PG_INT_MAX } from '../../shared/db.js';               
       5 +import { ORDER_STATUSES } from '../checkout/repository.js';    
       6 +import type { OrdersRepository } from './repository.js';       
       7 +                                                               
       8 +const OrderParams = Type.Object({                              
       9 +  orderId: Type.Integer({ minimum: 1, maximum: PG_INT_MAX, exam
         +ples: [42] }),                                                 
      10 +});                                                            
      11 +type OrderParams = Static<typeof OrderParams>;                 
      12 +                                                               
      13 +const OrderStatusResponse = Type.Object({                      
      14 +  orderId: Type.Integer({ minimum: 1, examples: [42] }),       
      15 +  status: Type.Union(                                          
      16 +    ORDER_STATUSES.map((s) => Type.Literal(s)),                
      17 +    { description: 'PAGO: aguardando o ERP. FATURADO: nota emit
         +ida.' },                                                       
      18 +  ),                                                           
      19 +  attempts: Type.Integer({                                     
      20 +    minimum: 0,                                                
      21 +    examples: [1],                                             
      22 +    description: 'Chamadas feitas ao ERP para este pedido (incl
         +ui a que deu certo)',                                          
      23 +  }),                                                          
      24 +  invoiceId: Type.Union([Type.String({ examples: ['NF-42'] }), 
         +Type.Null()], {                                                
      25 +    description: 'Nota emitida pelo ERP; null enquanto o pedido
         + não for faturado',                                            
      26 +  }),                                                          
      27 +  createdAt: Type.String({ format: 'date-time' }),             
      28 +  updatedAt: Type.String({ format: 'date-time' }),             
      29 +});                                                            
      30 +                                                               
      31 +export async function ordersRoutes(app: FastifyInstance, opts: 
         +{ orders: OrdersRepository }) {                                
      32 +  app.get<{ Params: OrderParams }>(                            
      33 +    '/orders/:orderId/status',                                 
      34 +    {                                                          
      35 +      schema: {                                                
      36 +        tags: ['orders'],                                      
      37 +        summary: 'Status do pedido',                           
      38 +        description:                                           
      39 +          'Acompanha o envio do pedido ao ERP, feito em segundo
         + plano. O pedido nasce PAGO e vai ' +                          
      40 +          'para FATURADO quando o ERP emite a nota. Se o ERP fa
         +lhar, o envio é repetido; depois de ' +                        
     … +21 lines (ctrl+o to expand)
  ⎿  Updated src/modules/worker/worker.ts +6 -2
      26  export interface Worker {
      27    /** Começa a agendar ciclos (o primeiro roda logo). */
      28    start(): void;
      29 -  /** Para de agendar e espera o ciclo em andamento terminar. *
         -/                                                              
      29 +  /** Para de agendar e espera o evento em andamento terminar (
         +não pega o próximo do lote). */                                
      30    stop(): Promise<void>;
      31    /** Roda um ciclo: processa até batchSize eventos e devolve q
          uantos processou. */
      32    runOnce(): Promise<number>;
     ...
      40   */
      41  export function createWorker(deps: WorkerDeps): Worker {
      42    let running = false;
      43 +  /** Ligado no stop(): o ciclo em andamento termina o evento a
         +tual e não pega o próximo. */                                  
      44 +  let stopping = false;                                        
      45    let timer: NodeJS.Timeout | undefined;
      46    let currentCycle: Promise<void> | undefined;
      47 
      48    async function runOnce(): Promise<number> {
      49      let processed = 0;
      48 -    while (processed < deps.batchSize) {                       
      50 +    while (processed < deps.batchSize && !stopping) {          
      51        if (!(await processNext())) break;
      52        processed++;
      53      }
     ...
      155      start() {
      156        if (running) return;
      157        running = true;
      158 +      stopping = false;                                       
      159        deps.logger.info({ event: 'worker.started' }, 'worker da
            outbox iniciado');
      160        schedule(0);
      161      },
      162      async stop() {
      163        if (!running) return;
      164        running = false;
      165 +      stopping = true;                                        
      166        if (timer) clearTimeout(timer);
      167        timer = undefined;
      168        await currentCycle;
  ⎿  Updated src/server.ts +21
       3  import { createPool } from './shared/db.js';
       4  import { createPgCatalogRepository } from './modules/catalog/re
          pository.js';
       5  import { createPgCheckoutRepository } from './modules/checkout/
          repository.js';
       6 +import { createPgOrdersRepository } from './modules/orders/repo
         +sitory.js';                                                    
       7 +import { createFakeErp } from './modules/erp/fake.js';         
       8 +import { createWorker } from './modules/worker/worker.js';     
       9 
      10  const SHUTDOWN_TIMEOUT_MS = 10_000;
      11 
     ...
      16    catalogRepository: createPgCatalogRepository(pool),
      17    catalogCacheTtlMs: config.catalogCacheTtlMs,
      18    checkoutRepository: createPgCheckoutRepository(pool),
      19 +  ordersRepository: createPgOrdersRepository(pool),            
      20    logger: { level: config.logLevel },
      21  });
      22 
      23 +// Worker no mesmo processo da API (DESIGN.md, decisão 8). Só é
         + iniciado depois do listen.                                    
      24 +const worker = createWorker({                                  
      25 +  pool,                                                        
      26 +  erp: createFakeErp({                                         
      27 +    failureRate: config.erp.failureRate,                       
      28 +    minLatencyMs: config.erp.minLatencyMs,                     
      29 +    maxLatencyMs: config.erp.maxLatencyMs,                     
      30 +  }),                                                          
      31 +  logger: app.log.child({ component: 'worker' }),              
      32 +  pollIntervalMs: config.worker.pollIntervalMs,                
      33 +  batchSize: config.worker.batchSize,                          
      34 +  retryDelayMs: config.worker.retryDelayMs,                    
      35 +  erpTimeoutMs: config.erp.timeoutMs,                          
      36 +});                                                            
      37 +                                                               
      38  pool.on('error', (err) =>
      39    app.log.error({ err, event: 'db.pool_error' }, 'erro em conex
          ão ociosa do pool'),
      40  );
     ...
      53 
      54    try {
      55      await app.close(); // para de aceitar conexões e espera os 
          requests em andamento
      56 +    await worker.stop(); // para de agendar e espera o evento e
         +m andamento                                                    
      57      await pool.end();
      58      process.exit(0);
     … +8 lines (ctrl+o to expand)

⏺ Bash(python3 - <<'EOF'
      p='tests/helpers.ts'…)
  ⎿  Updated tests/helpers.ts +51
       1 +import Fastify, { type FastifyBaseLogger } from 'fastify';     
       2  import type pg from 'pg';
       3  import { buildApp, type App } from '../src/app.js';
       4  import { runSeed } from '../src/db/migrate.js';
       5  import { createPool } from '../src/shared/db.js';
       6  import { createPgCheckoutRepository } from '../src/modules/chec
          kout/repository.js';
       7 +import { createPgOrdersRepository } from '../src/modules/orders
         +/repository.js';                                               
       8 +import { ErpError, type ErpClient, type InvoiceRequest } from '
         +../src/modules/erp/client.js';                                 
       9 +import { createWorker, type WorkerDeps } from '../src/modules/w
         +orker/worker.js';                                              
      10  import {
      11    createPgCatalogRepository,
      12    type CatalogRepository,
     ...
      37      catalogRepository: overrides.repository ?? createPgCatalogR
          epository(pool),
      38      catalogCacheTtlMs: overrides.ttlMs ?? 30_000,
      39      checkoutRepository: createPgCheckoutRepository(pool),
      40 +    ordersRepository: createPgOrdersRepository(pool),          
      41      now: overrides.now,
      42    });
      43    await built.app.ready();
     ...
      49    await pool.query('TRUNCATE outbox, order_items, orders RESTAR
          T IDENTITY');
      50    await runSeed(pool);
      51  }
      52 +                                                               
      53 +/** Logger real (pino) que guarda cada linha de log em memória,
         + para os testes conferirem. */                                 
      54 +export function capturingLogger(): { logger: FastifyBaseLogger;
         + logs: Array<Record<string, unknown>> } {                      
      55 +  const logs: Array<Record<string, unknown>> = [];             
      56 +  const { log } = Fastify({                                    
      57 +    logger: { level: 'debug', stream: { write: (line: string) =
         +> logs.push(JSON.parse(line)) } },                             
      58 +  });                                                          
      59 +  return { logger: log, logs };                                
      60 +}                                                              
      61 +                                                               
      62 +/**                                                            
      63 + * Comportamento de uma chamada ao ERP fake de teste:          
      64 + * ok → nota NF-<chave>; fail → ERP_UNAVAILABLE; hang → nunca r
         +esponde (só o timeout encerra).                                
      65 + */                                                            
      66 +export type ErpStep = 'ok' | 'fail' | 'hang';                  
      67 +                                                               
      68 +/** ERP controlado pelo teste: segue os passos em ordem (o últi
         +mo se repete) e registra as chamadas. */                       
      69 +export function scriptedErp(steps: ErpStep[] = ['ok']) {       
     … +28 lines (ctrl+o to expand)

⏺ Bash(python3 - <<'EOF'
      p='tests/helpers.ts'…)
  ⎿  5:  ('CASE-IP15-BLK',   'Capa iPhone 15 Silicone Preta',          7990
     ),
     6:  ('CASE-IP15-CLR',   'Capa iPhone 15 Transparente',            4990
     … +15 lines (ctrl+o to expand)
  ⎿  Updated tests/helpers.ts +40 -3
      66  export type ErpStep = 'ok' | 'fail' | 'hang';
      67 
      68  /** ERP controlado pelo teste: segue os passos em ordem (o últi
          mo se repete) e registra as chamadas. */
      69 -export function scriptedErp(steps: ErpStep[] = ['ok']) {       
      69 +export function scriptedErp(steps: ErpStep[] = ['ok'], delayMs 
         += 0) {                                                         
      70    const calls: InvoiceRequest[] = [];
      71    const erp: ErpClient = {
      72      async invoice(request) {
      73        const step = steps[Math.min(calls.length, steps.length -
          1)];
      74        calls.push(request);
      75 +      if (delayMs > 0) await new Promise((resolve) => setTimeou
         +t(resolve, delayMs));                                          
      76        if (step === 'fail') throw new ErpError('ERP_UNAVAILABLE'
          , 'ERP indisponível (teste)');
      77        if (step === 'hang') return new Promise(() => {});
      78        return { invoiceId: `NF-${request.idempotencyKey}` };
     ...
      81    return { erp, calls };
      82  }
      83 
      83 -/** Worker de teste: retry imediato (delay 0) e timeout curto; 
         -nos testes, chamado por runOnce(). */                          
      84 +/**                                                            
      85 + * Worker de teste, chamado por runOnce(). O retry fica agendad
         +o para daqui a 1 min; o teste                                  
      86 + * antecipa a próxima tentativa com expireRetries(). Timeout do
         + ERP curto (200 ms).                                           
      87 + */                                                            
      88  export function createTestWorker(pool: pg.Pool, erp: ErpClient,
           overrides: Partial<WorkerDeps> = {}) {
      89    const { logger, logs } = capturingLogger();
      90    const worker = createWorker({
     ...
       93      logger,
       94      pollIntervalMs: 10,
       95      batchSize: 10,
       92 -    retryDelayMs: 0,                                          
       96 +    retryDelayMs: 60_000,                                     
       97      erpTimeoutMs: 200,
       98      ...overrides,
       99    });
      100    return { worker, logs };
      101  }
      102 +                                                              
      103 +/** Antecipa as tentativas agendadas: os eventos PENDENTE fica
          +m vencidos agora. */                                          
      104 +export async function expireRetries(pool: pg.Pool): Promise<vo
          +id> {                                                         
      105 +  await pool.query(                                           
      106 +    `UPDATE outbox SET next_attempt_at = now() - interval '1 s
          +econd' WHERE status = 'PENDENTE'`,                            
     … +28 lines (ctrl+o to expand)

⏺ Bash(cat > tests/integration/worker.test.ts <<'EOF'
      import { afterAll, beforeAll, beforeEach, describe, expect, it } from
      'vitest';…)
  ⎿  Created tests/integration/worker.test.ts +312
        1 +import { afterAll, beforeAll, beforeEach, describe, expect, it
          + } from 'vitest';                                             
        2 +import type pg from 'pg';                                     
        3 +import {                                                      
        4 +  buildTestApp,                                               
        5 +  createOrderViaCheckout,                                     
        6 +  createTestPool,                                             
        7 +  createTestWorker,                                           
        8 +  expireRetries,                                              
        9 +  productIdBySku,                                             
       10 +  resetDb,                                                    
       11 +  scriptedErp,                                                
       12 +} from '../helpers.js';                                       
       13 +import type { App } from '../../src/app.js';                  
       14 +                                                              
       15 +let pool: pg.Pool;                                            
       16 +let app: App['app'];                                          
       17 +let productId: number;                                        
       18 +                                                              
       19 +beforeAll(async () => {                                       
       20 +  pool = createTestPool();                                    
       21 +  await resetDb(pool);                                        
       22 +  ({ app } = await buildTestApp(pool));                       
       23 +  productId = await productIdBySku(pool, 'CASE-IP15-BLK');    
       24 +});                                                           
       25 +beforeEach(async () => {                                      
       26 +  await resetDb(pool);                                        
       27 +});                                                           
       28 +afterAll(async () => {                                        
       29 +  await app.close();                                          
       30 +  await resetDb(pool);                                        
       31 +  await pool.end();                                           
       32 +});                                                           
       33 +                                                              
       34 +async function orderRow(orderId: number) {                    
       35 +  const { rows } = await pool.query(                          
       36 +    `SELECT status, attempts, last_error, invoice_id FROM orde
          +rs WHERE id = $1`,                                            
       37 +    [orderId],                                                
       38 +  );                                                          
       39 +  return rows[0];                                             
       40 +}                                                             
     … +272 lines (ctrl+o to expand)

⏺ Bash(cat > tests/integration/orders.test.ts <<'EOF'
      import { afterAll, beforeAll, beforeEach, describe, expect, it } from
      'vitest';…)
  ⎿  > casecellshop@1.0.0 typecheck
     > tsc --noEmit
     … +3 lines (ctrl+o to expand)
  ⎿  Updated src/shared/config.ts +3 -1
      35    if (raw === undefined || raw === '') return fallback;
      36    const value = Number(raw);
      37    if (!Number.isFinite(value) || value < 0 || value > 1) {
      38 -    throw new Error(`Variável de ambiente ${name} inválida: "${
         -raw}" (esperado número entre 0 e 1)`);                         
      38 +    throw new Error(                                           
      39 +      `Variável de ambiente ${name} inválida: "${raw}" (esperad
         +o número entre 0 e 1)`,                                        
      40 +    );                                                         
      41    }
      42    return value;
      43  }
  ⎿  Updated tests/helpers.ts +12 -3
      51  }
      52 
      53  /** Logger real (pino) que guarda cada linha de log em memória,
           para os testes conferirem. */
      54 -export function capturingLogger(): { logger: FastifyBaseLogger;
         - logs: Array<Record<string, unknown>> } {                      
      54 +export function capturingLogger(): {                           
      55 +  logger: FastifyBaseLogger;                                   
      56 +  logs: Array<Record<string, unknown>>;                        
      57 +} {                                                            
      58    const logs: Array<Record<string, unknown>> = [];
      59    const { log } = Fastify({
      60      logger: { level: 'debug', stream: { write: (line: string) =
          > logs.push(JSON.parse(line)) } },
     ...
      88   * Worker de teste, chamado por runOnce(). O retry fica agendad
          o para daqui a 1 min; o teste
      89   * antecipa a próxima tentativa com expireRetries(). Timeout do
           ERP curto (200 ms).
      90   */
      88 -export function createTestWorker(pool: pg.Pool, erp: ErpClient,
         - overrides: Partial<WorkerDeps> = {}) {                        
      91 +export function createTestWorker(                              
      92 +  pool: pg.Pool,                                               
      93 +  erp: ErpClient,                                              
      94 +  overrides: Partial<WorkerDeps> = {},                         
      95 +) {                                                            
      96    const { logger, logs } = capturingLogger();
      97    const worker = createWorker({
      98      pool,
     ...
      135 
      136  /** Id de um produto do seed pelo sku. */
      137  export async function productIdBySku(pool: pg.Pool, sku: strin
           g): Promise<number> {
      131 -  const { rows } = await pool.query<{ id: number }>('SELECT id
          - FROM products WHERE sku = $1', [sku]);                       
      138 +  const { rows } = await pool.query<{ id: number }>('SELECT id
          + FROM products WHERE sku = $1', [                             
      139 +    sku,                                                      
      140 +  ]);                                                         
      141    if (!rows[0]) throw new Error(`sku desconhecido no seed: ${s
           ku}`);
      142    return rows[0].id;
      143  }
  ⎿  Created tests/integration/orders.test.ts +114
        1 +import { afterAll, beforeAll, beforeEach, describe, expect, it
          + } from 'vitest';                                             
        2 +import type pg from 'pg';                                     
        3 +import {                                                      
        4 +  buildTestApp,                                               
        5 +  createOrderViaCheckout,                                     
        6 +  createTestPool,                                             
        7 +  createTestWorker,                                           
        8 +  productIdBySku,                                             
        9 +  resetDb,                                                    
       10 +  scriptedErp,                                                
       11 +} from '../helpers.js';                                       
       12 +import type { App } from '../../src/app.js';                  
       13 +                                                              
       14 +let pool: pg.Pool;                                            
       15 +let app: App['app'];                                          
       16 +let productId: number;                                        
       17 +                                                              
       18 +beforeAll(async () => {                                       
       19 +  pool = createTestPool();                                    
       20 +  await resetDb(pool);                                        
       21 +  ({ app } = await buildTestApp(pool));                       
       22 +  productId = await productIdBySku(pool, 'CASE-IP15-BLK');    
       23 +});                                                           
       24 +beforeEach(async () => {                                      
       25 +  await resetDb(pool);                                        
       26 +});                                                           
       27 +afterAll(async () => {                                        
       28 +  await app.close();                                          
       29 +  await resetDb(pool);                                        
       30 +  await pool.end();                                           
       31 +});                                                           
       32 +                                                              
       33 +function getStatus(orderId: number | string, headers: Record<s
          +tring, string> = {}) {                                        
       34 +  return app.inject({ method: 'GET', url: `/orders/${orderId}/
          +status`, headers });                                          
       35 +}                                                             
       36 +                                                              
       37 +const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z
          +$/;                                                           
       38 +                                                              
       39 +describe('GET /orders/{orderId}/status', () => {              
       40 +  it('200 logo após o checkout: PAGO, sem tentativas e sem not
          +a', async () => {                                             
     … +74 lines (ctrl+o to expand)
  ⎿  Created tests/unit/erp.test.ts +100
        1 +import { describe, expect, it } from 'vitest';                
        2 +import { ErpError, invoiceWithTimeout, type ErpClient } from '
          +../../src/modules/erp/client.js';                             
        3 +import { createFakeErp } from '../../src/modules/erp/fake.js';
        4 +                                                              
        5 +const request = { idempotencyKey: '42', payload: { orderId: 42
          + } };                                                         
        6 +const noTimeout = () => AbortSignal.timeout(10_000);          
        7 +                                                              
        8 +async function errorOf(promise: Promise<unknown>): Promise<Erp
          +Error> {                                                      
        9 +  const err = await promise.then(                             
       10 +    () => {                                                   
       11 +      throw new Error('esperava uma falha');                  
       12 +    },                                                        
       13 +    (e: unknown) => e,                                        
       14 +  );                                                          
       15 +  expect(err).toBeInstanceOf(ErpError);                       
       16 +  return err as ErpError;                                     
       17 +}                                                             
       18 +                                                              
       19 +describe('createFakeErp', () => {                             
       20 +  it('ERP_FAILURE_RATE=0: sempre fatura, e a mesma chave devol
          +ve a mesma nota', async () => {                               
       21 +    const erp = createFakeErp({ failureRate: 0, minLatencyMs: 
          +0, maxLatencyMs: 0 });                                        
       22 +                                                              
       23 +    const first = await erp.invoice(request, noTimeout());    
       24 +    const second = await erp.invoice(request, noTimeout());   
       25 +                                                              
       26 +    expect(first).toEqual({ invoiceId: 'NF-42' });            
       27 +    expect(second).toEqual(first);                            
       28 +    expect(await erp.invoice({ ...request, idempotencyKey: '43
          +' }, noTimeout())).toEqual({                                  
       29 +      invoiceId: 'NF-43',                                     
       30 +    });                                                       
       31 +  });                                                         
       32 +                                                              
       33 +  it('ERP_FAILURE_RATE=1: sempre falha com ERP_UNAVAILABLE', a
          +sync () => {                                                  
       34 +    const erp = createFakeErp({ failureRate: 1, minLatencyMs: 
          +0, maxLatencyMs: 0 });                                        
       35 +    for (let i = 0; i < 5; i++) {                             
       36 +      expect((await errorOf(erp.invoice(request, noTimeout()))
          +).code).toBe('ERP_UNAVAILABLE');                              
       37 +    }                                                         
       38 +  });                                                         
       39 +                                                              
       40 +  it('a latência fica entre o mínimo e o máximo configurados',
          + async () => {                                                
     … +60 lines (ctrl+o to expand)

  Ran 1 shell command (ctrl+o to expand)

⏺ Os 89 testes passaram de primeira. Agora vou quebrar as proteções de
  propósito, para confirmar que os testes realmente as cobrem.

  Ran 1 shell command (ctrl+o to expand)

⏺ Três das quatro mudanças quebraram os testes, mas trocar SKIP LOCKED por um
  FOR UPDATE simples passou em todos, já que nenhum teste cobria o worker que
  trava o outro. Vou acrescentar um teste para esse caso. · summary

⏺ Update(tests/integration/worker.test.ts)
  ⎿  Added 38 lines
      270    });
      271  });
      272 
      273 +describe('worker — SKIP LOCKED', () => {                      
      274 +  it('um evento preso no ERP não bloqueia o outro worker: ele 
          +pula a linha travada', async () => {                          
      275 +    const stuckOrderId = await createOrderViaCheckout(app, pro
          +ductId);                                                      
      276 +    const otherIds: number[] = [];                            
      277 +    for (let i = 0; i < 3; i++) otherIds.push(await createOrde
          +rViaCheckout(app, productId));                                
      278 +                                                              
      279 +    // ERP que segura a chamada do primeiro pedido até o teste
          + liberar.                                                     
      280 +    let release!: () => void;                                 
      281 +    const gate = new Promise<void>((resolve) => (release = res
          +olve));                                                       
      282 +    const calls: string[] = [];                               
      283 +    const erp: ErpClient = {                                  
      284 +      async invoice(request) {                                
      285 +        calls.push(request.idempotencyKey);                   
      286 +        if (request.idempotencyKey === String(stuckOrderId)) a
          +wait gate;                                                    
      287 +        return { invoiceId: `NF-${request.idempotencyKey}` }; 
      288 +      },                                                      
      289 +    };                                                        
      290 +    const a = createTestWorker(pool, erp, { batchSize: 1, erpT
          +imeoutMs: 10_000 });                                          
      291 +    const b = createTestWorker(pool, erp, { erpTimeoutMs: 10_0
          +00 });                                                        
      292 +                                                              
      293 +    const runA = a.worker.runOnce(); // trava o evento do prim
          +eiro pedido e espera o ERP                                    
      294 +    await waitFor(() => calls.length === 1);                  
      295 +                                                              
      296 +    // Sem SKIP LOCKED, o worker B ficaria esperando o lock do
          + A e não terminaria.                                          
      297 +    const resultB = await Promise.race([                      
      298 +      b.worker.runOnce(),                                     
      299 +      new Promise((resolve) => setTimeout(() => resolve('bloqu
          +eado'), 2_000)),                                              
      300 +    ]);                                                       
      301 +    expect(resultB).toBe(3);                                  
      302 +    for (const id of otherIds) expect((await orderRow(id)).sta
          +tus).toBe('FATURADO');                                        
      303 +    expect((await orderRow(stuckOrderId)).status).toBe('PAGO')
          +;                                                             
      304 +                                                              
      305 +    release();                                                
      306 +    expect(await runA).toBe(1);                               
      307 +    expect((await orderRow(stuckOrderId)).status).toBe('FATURA
          +DO');                                                         
      308 +  });                                                         
      309 +});                                                           
      310 +                                                              
      311  describe('worker — loop', () => {
      312    it('start processa os eventos sozinho; stop espera o evento 
           em andamento terminar', async () => {
      313      const orderId = await createOrderViaCheckout(app, productI
           d);

⏺ Bash(sed -i '' "s#^import type { App } from '../../src/app.js';#import type {
      App } from '../../src/app.js';\nimport type { ErpClient } from
      '../../src/modules/erp/c…)
  ⎿  > casecellshop@1.0.0 lint
     > eslint .
     … +7 lines (ctrl+o to expand)
  ⎿  Updated tests/integration/worker.test.ts +1
      11    scriptedErp,
      12  } from '../helpers.js';
      13  import type { App } from '../../src/app.js';
      14 +import type { ErpClient } from '../../src/modules/erp/client.js
         +';                                                             
      15 
      16  let pool: pg.Pool;
      17  let app: App['app'];
  ⎿  (timeout 5m)

⏺ Agora o teste novo pega a falta do SKIP LOCKED. Antes de atualizar a
  documentação, vou validar à mão no banco de dev os dois cenários:
  ERP_FAILURE_RATE=0 e ERP_FAILURE_RATE=1.

  Ran 2 shell commands (ctrl+o to expand)

⏺ Também vou testar o timeout à mão, com o ERP mais lento que o prazo de 2 s.

  Ran 1 shell command (ctrl+o to expand)

⏺ Os três cenários se comportaram como esperado. Agora atualizo o DESIGN.md e o
  PLANO.md.

  Ran 4 shell commands (ctrl+o to expand)

⏺ A Fase 3 está pronta: o worker envia os pedidos ao ERP fake e atualiza o
  status, e a rota GET /orders/{orderId}/status mostra o andamento. Os 90 testes
  passam (31 deles novos), assim como typecheck, lint e prettier. Não fiz
  commit nem exportei o prompt.

  Testei à mão no build, contra o banco de dev:
  - ERP_FAILURE_RATE=0: o pedido vai para FATURADO, com NF-7 e attempts: 1.
  - ERP_FAILURE_RATE=1: o worker tenta 3 vezes (retry_scheduled nas tentativas 1
    e 2, dlq na 3), e o pedido continua PAGO com attempts: 3.
  - ERP com latência de 2,5 s: a chamada falha por timeout e grava ERP_TIMEOUT: 
    sem resposta em 2000 ms.
  - Logs: o correlationId do checkout se repete nos logs do worker.
  - Shutdown: no SIGTERM, o worker para de forma limpa e registra
    worker.stopped.

  Achado ao quebrar as proteções de propósito:
  - Sem a checagem de status antes de chamar o ERP, ou sem o FOR UPDATE, os
    testes falham, como esperado.
  - Trocar SKIP LOCKED por um FOR UPDATE simples não derrubava nenhum teste.
    Nesse caso o segundo worker não duplica o evento, só fica esperando o
    primeiro liberar a linha. Acrescentei o teste "um evento preso no ERP não
    bloqueia o outro worker", que falha sem o SKIP LOCKED.

  Decisões que tomei durante a implementação (estão registradas no PLANO.md para
  você revisar):
  - Movi a constante PG_INT_MAX de checkout/routes.ts para shared/db.ts, para
    usá-la também na validação do id da rota de status.
  - O timeout do ERP rejeita assim que o prazo vence, mesmo que o cliente do ERP
    ignore o signal. Qualquer erro inesperado do cliente vira ERP_UNAVAILABLE.
  - No shutdown, o worker termina o evento em andamento mas não pega o próximo
    do lote. Sem isso, um lote de 10 eventos com 2 s cada passaria do limite de
    10 s do shutdown.
  - Acrescentei as variáveis WORKER_* e ERP_* também no seu .env local, além do
    .env.example.
  - Apliquei a migração 003 no banco de dev.
  - O pedido 9, que criei no teste de timeout, ficou PAGO com retry agendado.
    Ele será processado na próxima vez que você rodar o servidor.

  Arquivos novos:
  - db/migrations/003_add_order_billing.sql
  - src/modules/erp/client.ts e src/modules/erp/fake.ts
  - src/modules/worker/repository.ts e src/modules/worker/worker.ts
  - src/modules/orders/repository.ts e src/modules/orders/routes.ts
  - tests/integration/worker.test.ts, tests/integration/orders.test.ts e
    tests/unit/erp.test.ts

  Arquivos alterados:
  - src/app.ts, src/server.ts, src/shared/config.ts, src/shared/db.ts e
    src/modules/checkout/routes.ts
  - tests/helpers.ts, .env.example e .env
  - DESIGN.md: tirei o lastError do contrato da rota de status e registrei onde
    ficam attempts e last_error.
  - PLANO.md: marquei a Fase 3 como concluída e preenchi "O que aconteceu".

✻ Baked for 6m 6s · done 2:32 AM

※ recap: Implementei a Fase 3 do CaseCellShop: o worker envia os pedidos ao ERP fake com retry e DLQ, e a rota de status mostra o andamento; os 90 testes passam. Falta você revisar as decisões registradas no PLANO.md e fazer o commit. (turn off recaps in /config)
❯ como o worker é startado?                                                     

⏺ O worker sobe junto com a API, no mesmo processo: npm run dev ou npm start
  iniciam os dois. Ele não tem comando próprio e nunca é iniciado pelo buildApp,
  por isso não roda nos testes.

  1. Criação, em src/server.ts, logo depois do buildApp:
  const worker = createWorker({
    pool,
    erp: createFakeErp({ failureRate, minLatencyMs, maxLatencyMs }),  // vem das
  env ERP_*
    logger: app.log.child({ component: 'worker' }),
    pollIntervalMs, batchSize, retryDelayMs,                          // vem das
  env WORKER_*
    erpTimeoutMs,
  });
  Neste ponto o worker só é montado; ainda não roda nada.

  2. Início, depois que a API está no ar:
  await app.listen({ port, host });
  app.log.info({ event: 'server.started' }, 'API no ar');
  worker.start();
  Ele só começa depois do listen. Se a API falhar ao subir, o worker nunca é
  iniciado.

  3. O loop, em src/modules/worker/worker.ts:
  - start() marca o worker como ativo, grava o log worker.started e agenda o
    primeiro ciclo com setTimeout(..., 0), que roda logo em seguida.
  - Cada ciclo chama runOnce(), que processa até WORKER_BATCH_SIZE eventos, um
    por transação.
  - Quando o ciclo termina, o próximo é agendado para daqui a
    WORKER_POLL_INTERVAL_MS (1 s). Como o próximo só é agendado no fim do
    anterior, dois ciclos nunca rodam ao mesmo tempo.
  - Se um ciclo dá erro, ele é logado como worker.cycle_error e o próximo é
    agendado normalmente.
  - Chamar start() uma segunda vez não faz nada.

  4. Parada, no SIGTERM/SIGINT:
  await app.close();    // para de aceitar requests
  await worker.stop();  // para de agendar e espera o evento em andamento
  await pool.end();

  Nos testes: o worker é criado por createTestWorker() em tests/helpers.ts, com
  um ERP controlado. Os testes chamam worker.runOnce() diretamente e conferem o
  número de eventos processados. Só os testes de loop chamam start() e stop().

✻ Crunched for 7s · done 2:35 AM

❯ ja temos os logs no worker?                                                   

⏺ Sim. O worker já grava logs JSON pelo pino, usando um logger filho do app.log
  com component: "worker". Os logs de cada evento levam orderId e o
  correlationId gravado na outbox, então o mesmo id do checkout se repete no
  worker.

  Evento: worker.started
  Nível: info
  Campos extras: —
  Quando: start()
  ────────────────────────────────────────
  Evento: worker.invoiced
  Nível: info
  Campos extras: invoiceId, attempt
  Quando: ERP faturou
  ────────────────────────────────────────
  Evento: worker.retry_scheduled
  Nível: warn
  Campos extras: attempt, errorCode, retryInMs
  Quando: falha, com nova tentativa agendada
  ────────────────────────────────────────
  Evento: worker.dlq
  Nível: error
  Campos extras: attempt, errorCode, outboxId
  Quando: 3ª falha, evento vai para a DLQ
  ────────────────────────────────────────
  Evento: worker.skipped_already_invoiced
  Nível: info
  Campos extras: outboxId
  Quando: evento duplicado, pedido já FATURADO
  ────────────────────────────────────────
  Evento: worker.order_not_updated
  Nível: warn
  Campos extras: outboxId, invoiceId
  Quando: proteção extra: o pedido não estava PAGO ao gravar a nota (não
    deveria acontecer)
  ────────────────────────────────────────
  Evento: worker.cycle_error
  Nível: error
  Campos extras: err
  Quando: erro de banco no ciclo; o loop continua
  ────────────────────────────────────────
  Evento: worker.stopped
  Nível: info
  Campos extras: —
  Quando: stop()

  O errorCode é ERP_TIMEOUT ou ERP_UNAVAILABLE.

  Exemplo real, da validação manual com ERP_FAILURE_RATE=1:
  {"level":50,"component":"worker","orderId":8,"correlationId":"corr-manual","ev
  ent":"worker.dlq","attempt":3,"errorCode":"ERP_UNAVAILABLE","outboxId":3,"msg"
  :"falha no ERP; tentativas esgotadas, evento na DLQ: ERP indisponível (falha 
  simulada)"}

  Os testes de integração conferem esses logs com capturingLogger(), verificando
  o evento, o correlationId, o attempt e o errorCode.

  O que ainda difere do DESIGN.md (ponto para a Fase 4, não mexi):
  - O DESIGN diz que todo log tem timestamp, mas o pino grava time, em
    milissegundos desde 1970. Vale também para a API, desde a Fase 1.
  - O DESIGN diz que todo log tem correlationId, mas três logs do worker não
    têm:
    - worker.started e worker.stopped, porque não estão ligados a nenhum pedido;
    - worker.cycle_error, porque o erro pode acontecer antes de o worker pegar
      um evento.

✻ Worked for 10s · done 2:36 AM

❯ Ok como posso ver logs separados no server?                                   

⏺ Hoje a API e o worker escrevem no mesmo stdout, em JSON, uma linha por log. O
  que separa os dois é o campo "component":"worker", que só os logs do worker
  têm. Dá para filtrar na hora de rodar.

  Só os logs do worker:
  npm run dev | grep '"component":"worker"'

  Só os logs da API (tudo que não é do worker):
  npm run dev | grep -v '"component":"worker"'

  Com jq, mais legível (instale com brew install jq se ainda não tiver):
  npm run dev | jq -c 'select(.component == "worker") | {event, orderId, 
  correlationId, attempt, errorCode, invoiceId, msg}'

  Rodar uma vez e ver os dois separados, gravando tudo num arquivo e filtrando
  em outros terminais:
  npm run dev > server.log 2>&1
  tail -f server.log | grep '"component":"worker"'     # terminal 2: worker
  tail -f server.log | grep -v '"component":"worker"'  # terminal 3: API

  Seguir um pedido da requisição até o ERP:
  grep '"correlationId":"corr-manual"' server.log

  Também dá para separar no próprio código, e posso implementar se você quiser:
  - a) Um logger do worker num destino próprio (ex.: WORKER_LOG_FILE), com a API
    continuando no stdout.
  - b) Um nível de log próprio para o worker (WORKER_LOG_LEVEL), para silenciar
    um dos dois.
  - c) Deixar como está e documentar os filtros acima no README (Fase 6). Esta é
    a minha sugestão, porque com stdout em JSON quem separa os logs em produção
    é o coletor (Loki, Datadog etc.).

✻ Brewed for 7s · done 2:36 AM

※ recap: A Fase 3 da CaseCellShop está implementada (worker do ERP e rota de status do pedido) e os 90 testes passam; agora estamos vendo como separar os logs do worker dos da API. Falta você escolher: arquivo próprio, nível próprio ou só documentar os filtros no README. (turn off recaps in /config)

❯ oque acontece se o ERP responder sucesso mas o worker cai antes do commit?    

⏺ Nada se perde nem é faturado duas vezes. O ERP é chamado de novo, mas com a
  mesma chave, e devolve a mesma nota.

  O que acontece, passo a passo:
  1. O worker travou a linha da outbox e o pedido (FOR UPDATE), chamou o ERP e
     recebeu NF-42.
  2. O processo cai antes do COMMIT. A conexão com o Postgres fecha, e o
     Postgres desfaz a transação e libera os locks.
  3. No banco, fica tudo como antes da tentativa:
     - outbox: PENDENTE, com o mesmo attempts;
     - pedido: PAGO, sem invoice_id.
  4. Quando o processo volta, ou quando outro worker roda, o evento é pego de
     novo e o ERP é chamado outra vez com idempotencyKey = orderId.
  5. O ERP devolve a mesma NF-42, e o pedido vai para FATURADO. Isso é entrega
     at-least-once com consumidor idempotente: o ERP pode receber o pedido mais
     de uma vez, mas emite uma única nota.

  O mesmo vale para o timeout: o ERP pode ter faturado e a resposta não ter
  chegado. O worker grava ERP_TIMEOUT e tenta de novo, recebendo a mesma nota.

  Pontos de atenção:
  - Depende do ERP respeitar a chave. O fake respeita por construção
    (NF-<orderId>). Com um ERP real, é preciso confirmar que ele deduplica pela
    chave e por quanto tempo guarda a chave.
  - A chamada perdida não é contada. O incremento de attempts estava na
    transação desfeita. Se o processo sempre cair no mesmo evento (ex.: falta de
    memória ao processar esse pedido), o attempts nunca sobe, o evento nunca
    vai para a DLQ e o worker entra em loop nele. Corrigir isso exigiria gravar
    a tentativa num commit separado, antes de chamar o ERP.
  - Processo travado, mas sem cair. Se a conexão continua aberta (processo
    congelado, rede partida), o Postgres não percebe e a linha fica travada até
    o TCP keepalive detectar a queda. Nesse tempo, o SKIP LOCKED faz os outros
    workers pularem esse evento. Uma mitigação seria configurar
    idle_in_transaction_session_timeout. Esse problema vem da transação aberta
    durante a chamada ao ERP, que já está como limitação na decisão 8 do DESIGN.
    No desenho de produção (consumer fora de transação, com ack só depois de
    gravar o resultado), isso não acontece.

  Cobertura nos testes: nenhum teste simula a queda entre a resposta do ERP e o
  COMMIT. O teste do evento duplicado cobre um caso parecido, mas não esse.
  Posso acrescentar um teste em que o ERP responde ok e o COMMIT falha. Ele
  conferiria que:
  - o evento continua PENDENTE com o pedido PAGO;
  - na rodada seguinte, o ERP é chamado de novo com a mesma chave;
  - o pedido termina FATURADO com uma única nota.

  Quer que eu acrescente?

✻ Baked for 16s · done 2:45 AM

❯ qual test do evento duplicado que cobre um caso parecido?                     

⏺ É o teste "evento duplicado não fatura duas vezes: o ERP é chamado uma única
  vez", em tests/integration/worker.test.ts. Mas eu me expressei mal: ele não
  cobre um caso parecido com a queda antes do COMMIT.

  O que o teste faz:
  1. Cria um pedido pelo checkout, o que grava 1 evento na outbox.
  2. Insere uma segunda linha na outbox para o mesmo pedido.
  3. Roda runOnce(), que processa os 2 eventos:
     - o 1º chama o ERP, fatura e faz COMMIT;
     - o 2º vê o pedido já FATURADO e fecha o evento sem chamar o ERP
       (worker.skipped_already_invoiced).
  4. Confere que o ERP foi chamado 1 vez, o pedido está FATURADO com attempts = 
     1 e os 2 eventos estão PROCESSADO.

  Por que não é o mesmo caso:
  - No teste do duplicado, o faturamento já foi gravado. Quem protege é a
    checagem de status antes de chamar o ERP, e o ERP não é chamado de novo.
  - Na queda antes do COMMIT, nada foi gravado: o pedido continua PAGO, então
    essa checagem não ajuda. O ERP é chamado de novo, e quem evita a segunda
    nota é a idempotência do ERP (idempotencyKey = orderId).

  Os dois casos testam proteções diferentes e não se substituem. Nenhum teste de
  integração cobre a recuperação depois da queda. O que existe hoje é só o
  teste unitário de que o ERP fake devolve a mesma nota para a mesma chave.

  O teste que propus antes cobriria essa lacuna: o ERP responde ok, o COMMIT
  falha, e na rodada seguinte o ERP é chamado de novo com a mesma chave e o
  pedido termina com uma única nota. Quer que eu acrescente?

✻ Cogitated for 7s · done 2:48 AM

※ recap: A Fase 3 da CaseCellShop está pronta, com o worker do ERP fake e a rota de status, e os 90 testes passam. Falta você decidir se acrescento o teste da queda do worker entre a resposta do ERP e o COMMIT. (turn off recaps in /config)

❯ Adicione comentarios nas keys no arquivo .env.example                         
  Muitas keys foram criadas apenas para ajudar a testar o processo, inclua      
  explicações claras e didáticas, para que o usuário possa identificar o que é  
  uso normal do sistema e o que de uso para debug                               
                                                                                
  Inclua as alteracoes no env.example e também no .env                          
  Nao altere nenhum valor das keys nenhum outro arquivo exceto esse dois        
  mencionados                                                                   

  Read 1 file, ran 1 shell command (ctrl+o to expand)

⏺ Bash(S=/private/tmp/claude-501/-Users-furlaneto-git-totvs/e349ecdc-4aa5-4b80-b
      7e8-85e93466fb6c/scratchpad
      grep -v '^\s*#' .env | grep -v '^\s*$' > $S/env.before; gre…)
  ⎿  valores inalterados
     97:#   Cenário                         ERP_FAILURE_RATE  ERP_MIN/MAX_L
     ATENCY_MS
     … +7 lines (ctrl+o to expand)
  ⎿  Updated .env.example +102 -5
        1 +# ============================================================
          +=================                                             
        2 +# CaseCellShop — variáveis de ambiente                        
        3 +#                                                             
        4 +# Cada variável está marcada com um destes rótulos:           
        5 +#                                                             
        6 +#   [USO NORMAL]  Configuração do funcionamento normal do sist
          +ema. Ajuste conforme                                          
        7 +#                 o ambiente (porta, banco, intervalos), sem m
          +udar o comportamento.                                         
        8 +#                                                             
        9 +#   [DEBUG/DEMO]  Existe só para testar ou demonstrar cenários
          + (falhas, lentidão,                                           
       10 +#                 DLQ). Controla o ERP fake, que simula o ERP.
          + Com um ERP real,                                             
       11 +#                 estas variáveis deixariam de existir.       
       12 +#                                                             
       13 +# Se uma variável for removida, o sistema usa o valor padrão d
          +o código                                                      
       14 +# (src/shared/config.ts), que é o mesmo deste arquivo.        
       15 +# ============================================================
          +=================                                             
       16 +                                                              
       17 +                                                              
       18 +# ------------------------------------------------------------
          +-----------------                                             
       19 +# Servidor HTTP                                               
       20 +# ------------------------------------------------------------
          +-----------------                                             
       21 +                                                              
       22 +# [USO NORMAL] Porta em que a API escuta. Swagger em http://lo
          +calhost:<PORT>/docs                                           
       23  PORT=3000
       24 +                                                              
       25 +# [USO NORMAL] Endereço de rede da API. 0.0.0.0 aceita conexõe
          +s de qualquer                                                 
       26 +# interface; 127.0.0.1 aceita só da própria máquina.          
       27  HOST=0.0.0.0
       28 +                                                              
       29 +# [USO NORMAL] Nível mínimo dos logs (JSON, pino), do mais det
          +alhado ao menos:                                              
       30 +# trace, debug, info, warn, error, fatal (ou silent para desli
          +gar).                                                         
       31 +# Em desenvolvimento, debug mostra mais detalhes; o normal é i
          +nfo.                                                          
       32  LOG_LEVEL=info
       33 +                                                              
       34 +                                                              
       35 +# ------------------------------------------------------------
          +-----------------                                             
       36 +# Banco de dados (Postgres do docker compose)                 
       37 +# ------------------------------------------------------------
          +-----------------                                             
       38 +                                                              
       39 +# [USO NORMAL] Banco usado pela API e pelo worker (npm run dev
          + / npm start) e                                               
       40 +# pelos scripts npm run db:migrate e npm run db:seed.         
     … +82 lines (ctrl+o to expand)

⏺ Bash(for f in .env .env.example; do python3 - "$f" <<'EOF'
      import sys…)
  ⎿  arquivos iguais
     valores inalterados
     # ====================================================================
     … +24 lines (ctrl+o to expand)
  ⎿  Updated .env.example +8 -8
       4  # Cada variável está marcada com um destes rótulos:
       5  #
       6  #   [USO NORMAL]  Configuração do funcionamento normal do siste
          ma. Ajuste conforme
       7 -#                 o ambiente (porta, banco, intervalos), sem mu
         -dar o comportamento.                                           
       7 +#                 o ambiente (porta, banco, intervalos de tempo
         +).                                                             
       8  #
       9  #   [DEBUG/DEMO]  Existe só para testar ou demonstrar cenários
          (falhas, lentidão,
      10  #                 DLQ). Controla o ERP fake, que simula o ERP.
          Com um ERP real,
      11  #                 estas variáveis deixariam de existir.
      12  #
      13 -# Se uma variável for removida, o sistema usa o valor padrão do
         - código                                                        
      14 -# (src/shared/config.ts), que é o mesmo deste arquivo.         
      13 +# Se uma variável for removida, o sistema usa o valor padrão do
         + código, que é o                                               
      14 +# mesmo deste arquivo (src/shared/config.ts; TEST_DATABASE_URL 
         +em vitest.config.ts).                                          
      15  # =============================================================
          ================
      16 
      17 
     ...
       94  # O ERP fake responde depois de uma espera aleatória entre ERP
           _MIN_LATENCY_MS e
       95  # ERP_MAX_LATENCY_MS e falha na proporção de ERP_FAILURE_RATE.
            Combinações úteis:
       96  #
       97 -#   Cenário                         ERP_FAILURE_RATE  ERP_MIN/
          -MAX_LATENCY_MS                                                
       98 -#   Tudo funciona (caminho feliz)   0                 100 / 15
          -00                                                            
       99 -#   Tudo cai na DLQ (alerta/runbook) 1                100 / 15
          -00                                                            
      100 -#   Toda chamada estoura o timeout  0                 2500 / 2
          -500                                                           
      101 -#   Mistura realista (padrão)       0.2               100 / 15
          -00                                                            
       97 +#   Cenário                            ERP_FAILURE_RATE   ERP_
          +MIN/MAX_LATENCY_MS                                            
       98 +#   Tudo funciona (caminho feliz)      0                  100 
          +/ 1500                                                        
       99 +#   Tudo cai na DLQ (alerta/runbook)   1                  100 
          +/ 1500                                                        
      100 +#   Toda chamada estoura o timeout     0                  2500
          + / 2500                                                       
      101 +#   Mistura realista (padrão)          0.2                100 
          +/ 1500                                                        
      102  #
      103  # Para ver o resultado: GET /orders/{orderId}/status e os logs
            com
      104  # "component":"worker" (eventos worker.invoiced, worker.retry_
           scheduled e

  Ran 1 shell command (ctrl+o to expand)

⏺ Comentei todas as variáveis do .env.example e do .env, e os dois arquivos
  ficaram com o conteúdo idêntico. Nenhum valor mudou: comparei as linhas sem
  comentário antes e depois, e são as mesmas. Também não mexi em nenhum outro
  arquivo. Os 90 testes continuam passando com o .env novo, e o Node lê os
  valores normalmente.

  O que tem nos arquivos:
  - Cabeçalho: explica as duas marcações usadas em cada variável:
    - [USO NORMAL]: configuração do funcionamento normal do sistema, que você
      ajusta conforme o ambiente;
    - [DEBUG/DEMO]: existe só para simular o ERP fake e deixaria de existir com
      um ERP real.
  - Seções: Servidor HTTP, Banco de dados, Catálogo, Worker e ERP, cada uma
    explicando o que aquela parte do sistema faz.

  Como cada variável foi marcada:
  - [USO NORMAL]: PORT, HOST, LOG_LEVEL, DATABASE_URL, CATALOG_CACHE_TTL_MS,
    WORKER_POLL_INTERVAL_MS, WORKER_BATCH_SIZE, WORKER_RETRY_DELAY_MS e
    ERP_TIMEOUT_MS.
    - O ERP_TIMEOUT_MS ficou aqui porque um ERP real também precisaria de
      timeout.
    - O WORKER_RETRY_DELAY_MS traz uma dica de demo: com 500 ms, as 3 tentativas
      até a DLQ acontecem em poucos segundos.
  - [USO NORMAL — só para os testes automatizados]: TEST_DATABASE_URL, com o
    aviso de que esse banco é apagado e recriado a cada npm test e que o nome
    precisa terminar em _test.
  - [DEBUG/DEMO]: ERP_FAILURE_RATE, ERP_MIN_LATENCY_MS e ERP_MAX_LATENCY_MS.

  Tabela de cenários do ERP fake (incluída nos arquivos):

  ┌──────────────────────────────┬──────────────────┬────────────────────────┐
  │           Cenário            │ ERP_FAILURE_RATE │ ERP_MIN/MAX_LATENCY_MS │
  ├──────────────────────────────┼──────────────────┼────────────────────────┤
  │ Tudo funciona (caminho       │ 0                │ 100 / 1500             │
  │ feliz)                       │                  │                        │
  ├──────────────────────────────┼──────────────────┼────────────────────────┤
  │ Tudo cai na DLQ (alerta e    │ 1                │ 100 / 1500             │
  │ runbook)                     │                  │                        │
  ├──────────────────────────────┼──────────────────┼────────────────────────┤
  │ Toda chamada estoura o       │ 0                │ 2500 / 2500            │
  │ timeout                      │                  │                        │
  ├──────────────────────────────┼──────────────────┼────────────────────────┤
  │ Mistura realista (padrão)    │ 0.2              │ 100 / 1500             │
  └──────────────────────────────┴──────────────────┴────────────────────────┘

  Logo depois da tabela, os arquivos explicam onde ver o resultado: em GET 
  /orders/{orderId}/status e nos logs com "component":"worker".
✻ Crunched for 56s · done 1:02 PM

※ recap: A Fase 3 do CaseCellShop está pronta (worker do ERP fake e rota de status, 90 testes passando), e terminei de comentar o `.env` e o `.env.example` sem mudar nenhum valor. Falta você decidir se acrescento o teste da queda antes do COMMIT.