▗ ▗   ▖ ▖  Claude Code v2.1.335
           Opus 5.5 · Claude Pro
 ▘▘   ▝▝   ~/git/totvs/casecellshop


❯ Eu comecei o projeto casecellshop, mas esqueci de gerar o .AGENTS             
  Leia os arquivos (casecellshop/package.json, casecellshop/src,                
  casecellshop/tests, casecellshop/db, casecellshop/docker-compose.yml,         
  specs/DESIGN.md, specs/PLAN.md) e gere o .AGENTS que deve ser curto em até 60 
  linhas para ajudar agentes de IA. Inclua também o que não for obvio.          
                                                                                
  Inclua:                                                                       
  Oque é o projeto;                                                             
  Comando necessarios para subir                                                
  Referencias para specs/PLAN.md e specs/DESIGN.md                              
  Regras de negocio obrigatorias: Atomic update para os pedidos, o pedido e a   
  outbox sao gravados na mesma transacao do banco, cache é invalidado depois de 
  commit, o worker deve ser idepotente                                          
  Os testes precisam de postgres e usam a base especifica que vem no .env       
  (TEST_DATABASE_URL)                                                           
                                                                                
  Náo inclua nada ambíguo, e se algo nao estiver claro pergunte antes.          

  Read 1 file, listed 1 directory, ran 1 shell command (ctrl+o to expand)

⏺ Answered Claude's questions:
  ⎿  · Qual nome de arquivo usar? Você pediu ".AGENTS", mas a convenção que os 
     agentes de IA (Codex, Claude Code, Cursor etc.) leem automaticamente é 
     "AGENTS.md". → AGENTS.md (Recomendado)
     · specs/PLAN.md não existe; o arquivo em casecellshop/specs se chama 
     PLANO.md. Devo referenciar specs/PLANO.md? → Sim, specs/PLANO.md 
     (Recomendado)
     · Onde salvar o arquivo? (a pasta specs está dentro de casecellshop/) → 
     casecellshop/ (Recomendado)

  Ran 1 shell command (ctrl+o to expand)

⏺ Write(AGENTS.md)
  ⎿  Wrote 58 lines to AGENTS.md
       1 # AGENTS.md — CaseCellShop
       2 
       3 API de loja de capas de celular (desafio TOTVS, Parte 1.B): catá
         logo com cache (`GET /products`),
       4 checkout assíncrono (`POST /checkout` → 202) e status do pedido
         (`GET /orders/{orderId}/status`).
       5 Um worker, no mesmo processo da API, envia os pedidos ao ERP fak
         e, com retry e DLQ.
       6 Stack: Node 22 (ESM, `tsx`), TypeScript, Fastify + TypeBox, Post
         gres 16 com `pg` e SQL puro (sem ORM), Vitest.
     … +52 lines (ctrl+o to expand)

  Read 1 file (ctrl+o to expand)

⏺ Criei o casecellshop/AGENTS.md com 58 linhas, seguindo as suas respostas: nome
  AGENTS.md, salvo na raiz do projeto e apontando para specs/PLANO.md.

  Conteúdo:
  - O que é o projeto: as 3 rotas, o worker que fatura no ERP fake e a stack
    usada.
  - Specs: quando o código diverge do specs/DESIGN.md, o motivo está registrado
    no specs/PLANO.md.
  - Como subir: cp .env.example .env, docker compose up -d, npm install,
    db:migrate, db:seed e npm run dev. Também lista o que rodar antes de
    concluir uma tarefa: typecheck, lint e test.
  - Regras obrigatórias, cada uma com o SQL ou o arquivo onde está:
    - baixa de estoque com atomic update, atualizando os itens em ordem de
      productId;
    - pedido, itens, baixa de estoque e outbox gravados na mesma transação;
      recusas não gravam nada;
    - cache invalidado só depois do COMMIT de um pedido novo;
    - worker idempotente, usando SKIP LOCKED, trava do pedido, UPDATE ... WHERE 
      status = 'PAGO' e idempotencyKey = orderId.
    - Incluí também a Idempotency-Key do checkout, que não estava na sua lista,
      porque é uma garantia do mesmo tipo.
  - Testes: precisam do Postgres e usam o banco de TEST_DATABASE_URL. Os
    arquivos rodam em sequência e há helpers prontos para testar o worker.
  - Pontos não óbvios:
    - o pedido nasce PAGO;
    - depois de 3 falhas no ERP, o evento vai para a DLQ e o pedido continua
      PAGO;
    - o formato do last_error, que não aparece na rota de status;
    - mudança no banco exige uma migração nova;
    - o cache pode responder X-Cache: STALE;
    - o formato único de erro;
    - os imports levam .js.

  Atenção: cada npm test apaga e recria o banco de teste. Por isso o nome do
  banco precisa terminar em _test, senão os testes não rodam. Deixei esse aviso
  em destaque no arquivo, porque é fácil um agente apagar dados sem perceber.

  O projeto ainda não tem README. Quando ele for escrito (Fase 6 do plano), vale
  incluir uma referência a ele no AGENTS.md.

✻ Churned for 49s · done 2:02 PM