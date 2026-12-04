▗ ▗   ▖ ▖  Claude Code v2.1.336
           Opus 5.5 · Claude Pro
 ▘▘   ▝▝   ~/git/totvs/casecellshop


❯ Execute a fase 6 do plano specs/PLANO.md                                      
                                                                                
  Ela preve criar o conteudo do README do projeto                               
  Instruções                                                                    
                                                                                
  Verifique os detalhes de design/implementação no arquivo specs/DESIGN.md      
                                                                                
                                                                                
  Required:                                                                     
                                                                                
  1 Antes de executar me faça perguntas sobre items que nao estao claros        
                                                                                
  2 Nao tome nenhuma decisao sem me perguntar                                   
  3 Ao fim das dúvidas me mostre o que concluiu para implementar                
  4 Somente comece a implementar depois que eu responder todas as dúvidas, e    
  confirmar que vc deve iniciar                                                 
  5 Você nao precisará fazer commits nem exportar o prompt                      
  6 Ao fim da implementacao (que deve acontecer somente depois que eu aprovar), 
  verifique se o arquivo .AGENTS.md precisa de alguma atualização devido as     
  suas mudanças, e me pergunte se eu aprovo as atualizações. Se eu aprovar      
  entao vc atualizará o arquivo .AGENTS.md                                      
  8 Incluir tb detalhes de como os items do exercicio Parte 1.B — Mini-tarefa   
  Prática Backend do arquivo casecellshop/III. Desafio - Senior (Backend).pdf   
  são atendidos, para cada item dos grupos (Back-end — API, cache e contrato,   
  Observabilidade, Concorrência, assíncrono e entrega) marque com um check, e   
  explique em no máximo uma linha como cada item foi atendido. Explique         
  qualquer simplificacao do item em no máximo mais uma linha.                   

  Read 1 file, listed 1 directory, ran 4 shell commands (ctrl+o to expand)

⏺ Li o PLANO.md, o DESIGN.md, o PDF do desafio, o .env.example, as migrações e o
  README dos cenários. Antes de começar, preciso que você decida alguns pontos.
  Em cada um deixei uma sugestão (Sug.).

  Dúvidas

  A. Local, idioma e estrutura
  1. Arquivo: casecellshop/README.md (raiz do repositório git), em português?
     Sug.: sim.
  2. Ordem das seções. Sug.:
     a. Resumo (o que é, stack, links para /docs e /metrics)
     b. Checklist da Parte 1.B
     c. Como rodar
     d. Variáveis de ambiente
     e. Contrato HTTP e exemplos curl
     f. Arquitetura (diagrama)
     g. Decisões e trade-offs
     h. Observabilidade (logs, métricas, traces e como seguir um pedido)
     i. Operação (dashboard, alertas e runbook)
     j. Testes e cenários de ponta a ponta
     k. Limitações e simplificações
     l. Melhorias conhecidas (os 7 TODOs)
     m. Uso de IA e prompts
  3. Diagrama de arquitetura: Mermaid (o GitHub desenha), ASCII ou nenhum? Sug.:
     Mermaid com o fluxo API → Postgres (orders + outbox) → worker → ERP fake.

  B. Checklist da Parte 1.B (seu item 8)

  4. Formato de cada item. Sug.: uma lista com ✅ <texto do item do PDF>, depois
     uma linha "Como:" e, só quando houver, uma linha "Simplificação:". A
     alternativa é uma tabela com as colunas Item | Como | Simplificação.
  5. Itens que entram: só os 3 grupos que você citou, ou também o grupo "Como
     entregar" (respostas da 1.A, link do repo, PROMPTS.md)? Sug.: só os 3
     grupos.
  6. Item "README documenta ... prompts de IA": a pasta prompts/ tem as fases 1
     a 4 e o create-agents.md. Faltam o fase-5-revisao.md, que o PLANO cita, e o
     da fase 6, que você disse para não exportar. Como trato isso?
     - (a) listo só os arquivos que existem;
     - (b) listo também os das fases 5 e 6 como "a exportar";
     - (c) outra forma.
  7. PROMPTS.md: o desafio pede um "PROMPTS.md quando aplicável". Crio um
     PROMPTS.md que aponta para prompts/, ou só uma seção no README com um
     resumo de uma linha por fase? Sug.: só a seção no README, sem arquivo novo.

  C. Conteúdo

  8. Decisões: um resumo curto (escolha, alternativa descartada e motivo, 2 ou 3
     linhas por decisão) com link para o specs/DESIGN.md, ou o texto completo?
     Sug.: resumo com link. Na mesma seção, cito as mudanças em relação ao
     DESIGN registradas no PLANO: fallback STALE, lastError fora da rota, span
     HTTP manual e as mudanças nas métricas.
  9. Dashboard e alertas: escrevo as consultas em PromQL (Prometheus/Grafana)?
     Coloco também o equivalente no Datadog? Incluo o SLO da vitrine (p95 < 300
     ms, que usa o bucket 0,3 s) e o do checkout, vindos da Parte 1.A? Sug.:
     PromQL, uma nota dizendo que no Datadog seria um monitor com a mesma
     métrica, e o SLO da vitrine e do checkout no dashboard.
  10. Alertas: só os 2 do DESIGN, "DLQ com eventos" (aviso, > 0 por 5 min) e
      "Outbox parada" (crítico, idade > 300 s)? Sug.: sim, só os 2.
  11. Runbook: só o da "DLQ com eventos", como pede o DESIGN, ou também o da
      "Outbox parada"? Sug.: só o da DLQ. Ele teria os passos:
      a. achar o pedido;
      b. buscar o erro nos logs pelo orderId / correlationId / traceId;
      c. verificar o ERP e o alerta de timeout já faturado (TODO 5);
      d. reprocessar com o SQL que volta a linha para PENDENTE, zera
         outbox.attempts e next_attempt_at = now() e mantém orders.attempts
         (TODO 6).
  12. "Como seguir um pedido" (logs → trace → /metrics): escrevo exemplos
      ilustrativos, ou rodo a API localmente (banco de dev, ERP_FAILURE_RATE=1)
      e copio logs e spans reais, resumidos? Sug.: rodar e usar a saída real,
      encurtada.
  13. Limitações: a lista seria:
      - pagamento (com a nota do DESIGN);
      - ids inteiros (em produção seriam UUID);
      - chave de checkout recusado não fica gravada;
      - chave nova com o mesmo pedido;
      - cache por instância;
      - transação aberta durante a chamada ao ERP;
      - worker no mesmo processo;
      - sem circuit breaker, reconciliação, backoff exponencial nem
        cancelamento;
      - spans só no console;
      - /metrics sem autenticação.

      Falta ou sobra algo?
  14. Os 7 TODOs da Fase 5: uma seção própria "Melhorias conhecidas", com
      problema e melhoria em 1 ou 2 linhas cada? Sug.: sim. Os itens 5 e 6
      também aparecem no runbook.
  15. Variáveis de ambiente: tabela resumida (variável, padrão, para que serve,
      USO NORMAL/DEMO) com link para o .env.example, ou só o link? Sug.: tabela
      resumida.
  16. Testes: cito o número de testes? Pelo PLANO são 121. Se citar, rodo npm 
      test para confirmar. Sug.: citar, confirmando antes, e listar o que cada
      grupo cobre. Os cenários de http-requests-test/ entram com uma tabela
      curta e link para o README deles.
  17. Parte 1.A: as respostas ficam fora do repositório, em ../III. Desafio - 
      Senior (Backend).md. O README faz referência a elas, por exemplo "coerente
      com as respostas da Parte 1.A", sem link? Sug.: sim, só a menção, sem
      link.

  D. PLANO.md

  18. No fim, atualizo a Fase 6 do specs/PLANO.md ("O que aconteceu" e ✅)? E a
      seção "Revisão crítica geral" (concorrência, idempotência, propagação de
      contexto), que diz "preencher ao final": preencho agora ou fica com você?
      Sug.: atualizar a Fase 6, mas sem a linha "Prompt:", já que não haverá
      export, e deixar a "Revisão crítica geral" com você, porque ela pede a sua
      validação humana.

  O que vou implementar (se você aceitar as sugestões)

  Um README.md novo na raiz do repositório, em português, com as 13 seções do
  item 2:
  - o checklist dos 3 grupos, com ✅, a linha "Como" e a linha "Simplificação"
    quando houver;
  - o diagrama Mermaid;
  - as decisões resumidas, com link para o DESIGN;
  - a observabilidade com o passo a passo de um pedido real;
  - o dashboard em PromQL com os SLOs, os 2 alertas e o runbook da DLQ com o SQL
    corrigido;
  - as limitações e os 7 TODOs.

  Antes de terminar, rodo npm run typecheck && npm run lint && npm test. No fim,
  proponho as mudanças no AGENTS.md e só aplico se você aprovar.

  Responda as dúvidas (pode ser só "aceito as sugestões, exceto X") e confirme
  que posso começar.

✻ Crunched for 57s · done 8:55 PM

❯ 1 Sim                                                                         
  2                                                                             
  a. Resumo (o que é, stack, links para /docs e /metrics)                       
  b. Variáveis de ambiente                                                      
  c. Como rodar                                                                 
  d. Checklist da Parte 1.B                                                     
  e. Contrato HTTP e exemplos curl                                              
  f. Arquitetura (diagrama)                                                     
  g. Decisões e trade-offs                                                      
  h. Observabilidade (logs, métricas, traces e como seguir um pedido)           
  i. Operação (dashboard, alertas e runbook)                                    
  j. Testes e cenários de ponta a ponta                                         
  k. Limitações e simplificações                                                
  l. Melhorias conhecidas (os 7 TODOs)                                          
   m. Uso de IA e prompts                                                       
  3 Concordo                                                                    
  4 Pode ser o item com check, e uma explicacao ou simplificacao logo embaixo   
  5 so os tres grupos citados                                                   
  6 c mencione que o fase-5-revisao.md foi esquecido de gerar                   
  7só a seção                                                                   
  8 resumo com link, mas 1 linha soh                                            
  9                                                                             
  Não inclua dashboard e alertas no README. Coloque só uma frase na seção de    
  observabilidade: "Os SLOs, alertas e o dashboard propostos estão na           
    Parte 1.A (Pergunta 3); as métricas que eles usam estão em /metrics."       
                                                                                
    Registre essa decisão no PLANO.md, na Fase 6, sem apagar a anotação da Fase 
  4. Algo como: "Dashboard e alertas não entram no README (previsto na          
    Fase 4). Os SLOs, alertas e o dashboard já foram propostos na Parte 1.A     
  (Pergunta 3), e o README só aponta para ela. As métricas que eles usariam     
    (outbox_events{status}, outbox_oldest_pending_age_seconds,                  
  http_request_duration_seconds com o bucket 0,3 s) estão em /metrics."         
    10                                                                          
  10 Sim, só os 2. Mantenha a seção curta: dashboard e alertas em tabelas,      
  runbook em até 5 passos, sem repetir explicações que já estão na Parte 1.A.   
  11 Sim, só o da DLQ, com os passos a–d. Na tabela de alertas, acrescente uma  
  coluna "Primeira ação". Para a "Outbox parada": ver se a API está no ar e     
  procurar worker.cycle_error nos logs.                                         
  12 Sim, use a saída real, encurtada. Não suba a API no banco de dev: rode     
  node cenarios.mjs 08 dentro de http-requests-test/ e use os logs e spans de   
  /tmp/casecellshop-cenarios/08-erp-falhando-dlq.log.                           
  13                                                                            
  A lista está boa. Acrescente:                                                 
  - um evento que falha por erro que não é do ERP (ex.: pedido não encontrado)  
  não ganha tentativa nem vai para a DLQ, e trava os eventos seguintes;         
  - no item do backoff: o worker também espera 1 s fixo depois de erro de ciclo 
  (banco fora).                                                                 
                                                                                
  No item dos ids inteiros, diga que, sem autenticação, dá para consultar o     
  status de qualquer pedido trocando o número.                                  
  14 Sim, seção própria, o mais curta possível: uma linha por item (problema →  
  melhoria). Não repita o que já está em "Limitações". Se um TODO já estiver    
  lá, deixe só em um dos lugares.                                               
  15 Sim, tabela resumida, com link para o .env.example. Na coluna "demo", só o 
  valor que provoca o cenário (ex.: ERP_FAILURE_RATE=1 → DLQ). E cite que os    
  cenários de http-requests-test/ já fazem essas combinações sozinhos.          
  16 Não cite o número de testes. Liste o que cada grupo cobre, uma linha por   
  grupo (ex.: "concorrência: N compras simultâneas não vendem além do           
  estoque"). Para os cenários de http-requests-test/, uma frase dizendo o que   
  eles provam (API real, worker, shutdown, queda, banco fora) e um link para o  
  README deles, sem tabela.                                                     
  17 Na verdade mudei o arquivo: III. Desafio - Senior (Backend).md e ele esta  
  dentro do projeto agora                                                       
  18 Sim para sua sugestao                                                      

  Ran 1 shell command (ctrl+o to expand)

⏺ O arquivo III. Desafio - Senior (Backend).md está na raiz do projeto, e a
  Pergunta 3 fica na linha 371. Vou colocar no README um link direto para ela.

  Uma contradição entre as respostas 9 e 10/11

  - Resposta 9: dashboard e alertas não entram no README; fica só a frase que
    aponta para a Parte 1.A. Essa decisão vai para o PLANO.
  - Respostas 10 e 11: dashboard e alertas em tabelas, com uma coluna "Primeira
    ação" na de alertas (para a "Outbox parada": ver se a API está no ar e
    procurar worker.cycle_error).

  Qual das duas vale?
  - (a) Vale a 9: a seção de Operação tem só o runbook da DLQ, e a de
    Observabilidade tem a frase com o link para a Pergunta 3. Isso basta para o
    item do checklist ("dashboard, alerta ou runbook"). A dica de primeira ação
    da "Outbox parada" se perde ou vai para dentro do runbook.
  - (b) Vale a 10/11: tabela curta de dashboard, tabela dos 2 alertas com
    "Primeira ação" e runbook. A frase da resposta 9 e a nota no PLANO deixam de
    valer.
  - (c) Meio-termo: sem dashboard e sem SLOs (ficam na Parte 1.A), mas com a
    tabela dos 2 alertas e a coluna "Primeira ação", porque esses alertas usam
    métricas específicas desta entrega. Nesse caso, a nota no PLANO diria que só
    o dashboard e os SLOs ficam de fora.

  O que vou implementar

  README.md na raiz, em português, nesta ordem:
  - a. Resumo: o que é, stack e links para /docs e /metrics.
  - b. Variáveis de ambiente: tabela resumida com variável, padrão, para que
    serve e uma coluna "demo" só com o valor que provoca o cenário (ex.:
    ERP_FAILURE_RATE=1 → DLQ). Link para o .env.example e uma nota dizendo que
    http-requests-test/ já faz essas combinações sozinho.
  - c. Como rodar: cp .env.example .env, docker compose up -d, npm install,
    migrate e seed, npm run dev, e como rodar os testes.
  - d. Checklist da Parte 1.B: só os 3 grupos. Cada item com ✅ e, logo abaixo,
    uma linha "Como" e, quando houver, uma linha "Simplificação".
  - e. Contrato HTTP e exemplos curl: as 3 rotas, o formato de erro e o Swagger
    em /docs.
  - f. Arquitetura: diagrama Mermaid com API → Postgres (orders + outbox) →
    worker → ERP fake.
  - g. Decisões e trade-offs: uma linha por decisão, com link para o
    specs/DESIGN.md.
  - h. Observabilidade:
    - logs, métricas e traces;
    - "como seguir um pedido" com a saída real, encurtada, do cenário 08 (node 
      cenarios.mjs 08, log em
      /tmp/casecellshop-cenarios/08-erp-falhando-dlq.log);
    - a frase com o link para a Parte 1.A (Pergunta 3), conforme a sua resposta
      em (a), (b) ou (c).
  - i. Operação: depende de (a), (b) ou (c). O runbook da DLQ tem até 5 passos:
    a. achar o pedido;
    b. buscar o erro nos logs pelo orderId / correlationId / traceId;
    c. verificar o ERP, com o aviso de que um timeout pode já ter sido faturado;
    d. reprocessar com o SQL que volta a linha para PENDENTE, zera
       outbox.attempts, usa next_attempt_at = now() e mantém orders.attempts.
  - j. Testes: uma linha por grupo dizendo o que ele cobre, sem citar o número
    de testes. Uma frase sobre os cenários de http-requests-test/ (API real,
    worker, shutdown, queda e banco fora) com link para o README deles.
  - k. Limitações e simplificações:
    - pagamento, com a nota do DESIGN;
    - ids inteiros: sem autenticação, dá para ver o status de qualquer pedido
      trocando o número; em produção seriam UUID;
    - a chave de um checkout recusado não fica gravada;
    - chave nova com o mesmo pedido;
    - cache por instância;
    - transação aberta durante a chamada ao ERP;
    - worker no mesmo processo;
    - sem circuit breaker, reconciliação ou cancelamento;
    - backoff: retry com delay fixo e espera fixa de 1 s depois de um erro de
      ciclo (banco fora);
    - evento com erro que não vem do ERP não ganha tentativa, não vai para a DLQ
      e trava os seguintes;
    - spans só no console;
    - /metrics sem autenticação.
  - l. Melhorias conhecidas: uma linha por TODO (problema → melhoria), sem
    repetir o que já está em "Limitações". O backoff (TODO 2) e o erro que não
    vem do ERP (TODO 1) ficam só em Limitações, já com a melhoria. O timeout que
    pode já estar faturado (TODO 5) e o zerar de attempts (TODO 6) ficam no
    runbook. Em "Melhorias" ficam o TODO 3 (timeouts do pool), o TODO 4 (log do
    Fastify sem event) e o TODO 7 (total_cents acima do limite do INTEGER).
  - m. Uso de IA e prompts: uma seção curta com uma linha por arquivo de
    prompts/. Ela diz que o fase-5-revisao.md não foi gerado (esquecido) e que o
    prompt da fase 6 não foi exportado.

  specs/PLANO.md:
  - marco a Fase 6 como ✅ e escrevo "O que aconteceu", sem a linha "Prompt:";
  - registro a decisão sobre dashboard e alertas conforme (a), (b) ou (c), sem
    apagar a anotação da Fase 4;
  - não mexo na "Revisão crítica geral", que fica com você.

  No fim: rodo npm run typecheck && npm run lint && npm test, que não devem
  mudar porque não toco no código, e proponho as mudanças no AGENTS.md para você
  aprovar.

  Responda (a), (b) ou (c) e confirme que posso começar.

✻ Baked for 29s · done 9:33 PM

※ recap: Estamos na Fase 6, o README do projeto, e o plano já está fechado. Falta você escolher a opção sobre dashboard e alertas, que se contradizem nas respostas 9 e 10/11: (a) ficam de fora, (b) entram em tabelas ou (c) entram só os alertas, sem dashboard. Depois, confirme que posso começar. (turn off recaps in /config)

❯ (b). Segue a seção 10 do DESIGN. Desconsidere a resposta 9 e não registre     
  nada no PLANO sobre isso                                                      

⏺ Vou seguir a (b) e a seção 10 do DESIGN, sem nota no PLANO sobre isso. Começo
  rodando o cenário 08 para pegar a saída real.

  Ran 3 shell commands (ctrl+o to expand)

⏺ Agora confiro alguns detalhes do código (headers, rotas, códigos de erro) para
  os exemplos curl e o checklist.

  Searched for 3 patterns, listed 2 directories, ran 1 shell command (ctrl+o to expand)

⏺ Já tenho os dados reais do cenário 08 (logs e spans). Agora escrevo o README.

⏺ Write(README.md)
  ⎿  Wrote 340 lines to README.md
      1 # CaseCellShop — Parte 1.B
      2 
      3 API de uma loja de capas de celular, feita para a mini-tarefa prá
        tica do desafio técnico sênior (backend):
      4 
      5 - `GET /products`: catálogo com cache em memória (TTL, single-fli
        ght e fallback stale);
      6 - `POST /checkout`: cria o pedido sem vender além do estoque, com
         `Idempotency-Key`, e responde `202 Accepted`;
      7 - `GET /orders/{orderId}/status`: acompanha o pedido enquanto um
     … +334 lines (~24 KB) (ctrl+o to expand)

⏺ Antes de rodar a verificação, confiro duas afirmações do README no código.

  Ran 1 shell command (ctrl+o to expand)

⏺ Depois de um erro de ciclo, o worker espera o mesmo WORKER_POLL_INTERVAL_MS (1
  s por padrão), não um valor fixo à parte. Ajusto o texto para refletir isso.

⏺ Update(README.md)
  ⎿  Added 1 line, removed 1 line
      310  - **Transação aberta durante a chamada ao ERP:** o worker segu
           ra o lock do evento e do pedido enquanto espera o ERP (até 2 s
           ). Aceitável aqui, mas não em produção, onde o consumer chamar
           ia o ERP fora da transação.
      311  - **Worker no mesmo processo da API:** não escala separado da
           API; em produção, relay da outbox → RabbitMQ → consumer (decis
           ão 8 do DESIGN).
      312  - **Sem circuit breaker, reconciliação com o ERP ou cancelamen
           to:** um pedido na DLQ depende do runbook, e uma nota emitida
           após um timeout só seria detectada pela reconciliação.
      313 -- **Backoff fixo:** o retry usa delay fixo (`WORKER_RETRY_DELA
          -Y_MS`), e depois de um erro de ciclo (banco fora) o worker tam
          -bém espera 1 s fixo, gerando um `worker.cycle_error` por segun
          -do. **Melhoria:** backoff exponencial até um limite, voltando 
          -ao intervalo normal no primeiro ciclo bem-sucedido.           
      313 +- **Backoff fixo:** o retry usa delay fixo (`WORKER_RETRY_DELA
          +Y_MS`), e depois de um erro de ciclo (banco fora) o worker tam
          +bém espera só o intervalo normal (`WORKER_POLL_INTERVAL_MS`, 1
          + s), gerando um `worker.cycle_error` por segundo. **Melhoria:*
          +* backoff exponencial até um limite, voltando ao intervalo nor
          +mal no primeiro ciclo bem-sucedido.                           
      314  - **Erro que não vem do ERP trava a outbox:** se um evento fal
           ha por outro motivo (pedido não encontrado, banco no `COMMIT`,
            bug), a transação é desfeita sem contar a tentativa; o evento
            não vai para a DLQ, volta primeiro a cada ciclo e trava os ev
           entos seguintes. **Melhoria:** gravar a falha numa nova transa
           ção (`WORKER_ERROR`, tentativa + 1, retry ou DLQ) e seguir o l
           ote.
      315  - **Spans só no console:** sem coletor (Jaeger, Datadog APM);
           o `traceId` nos logs permite juntar as peças.
      316  - **`/metrics` sem autenticação:** em produção, ficaria numa p
           orta interna ou atrás de autenticação.

  Ran 1 shell command (ctrl+o to expand)

⏺ O lint deu 39 erros. Vejo se têm a ver com o README (não deveriam).

  Ran 1 shell command (ctrl+o to expand)
⏺ Os 39 erros de lint são anteriores às minhas alterações, todos em
  http-requests-test/. Vou aplicar o Prettier ao README, conforme a convenção do
  projeto. · summary

⏺ Bash(cp README.md
      /private/tmp/claude-501/s/067628908405/scratchpad/README.before.md && npx
      prettier --write README.md && diff
      /private/tmp/claude-501/s/067628908405…)
  ⎿  README.md 54ms
     21,34c21,34
     < | Variável | Padrão | Para que serve | Demo |
     … +79 lines (ctrl+o to expand)
  ⎿  Updated README.md +42 -41
      18 
      19  Ficam no `.env`, copiado de [`.env.example`](.env.example), ond
          e cada variável está explicada. Sem o `.env`, valem os padrões
          do código, que são os mesmos do exemplo.
      20 
      21 -| Variável | Padrão | Para que serve | Demo |                  
      22 -|---|---|---|---|                                              
      23 -| `PORT` / `HOST` | `3000` / `0.0.0.0` | Porta e interface da A
         -PI | |                                                         
      24 -| `LOG_LEVEL` | `info` | Nível mínimo dos logs | |             
      25 -| `TRACING_CONSOLE_EXPORTER` | `true` | Imprime os spans no con
         -sole | `false` → só os logs (o `traceId` continua neles) |     
      26 -| `DATABASE_URL` | `.../casecellshop` | Banco da API, do worker
         - e dos scripts `db:*` | |                                      
      27 -| `TEST_DATABASE_URL` | `.../casecellshop_test` | Banco do `npm
         - test`, **apagado e recriado** a cada execução (o nome precisa 
         -terminar em `_test`) | |                                       
      28 -| `CATALOG_CACHE_TTL_MS` | `30000` | TTL do cache do catálogo |
         - |                                                             
      29 -| `WORKER_POLL_INTERVAL_MS` | `1000` | Intervalo entre os ciclo
         -s do worker | |                                                
      30 -| `WORKER_BATCH_SIZE` | `10` | Máximo de eventos por ciclo | | 
      31 -| `WORKER_RETRY_DELAY_MS` | `5000` | Espera antes de tentar de 
         -novo após uma falha no ERP | `500` → DLQ em poucos segundos |  
      32 -| `ERP_TIMEOUT_MS` | `2000` | Tempo máximo de espera pelo ERP |
         - |                                                             
      33 -| `ERP_FAILURE_RATE` | `0.2` | Proporção de falhas do ERP fake 
         -| `0` → tudo `FATURADO`; `1` → DLQ |                           
      34 -| `ERP_MIN_LATENCY_MS` / `ERP_MAX_LATENCY_MS` | `100` / `1500` 
         -| Latência simulada do ERP fake | `2500` / `2500` → `ERP_TIMEOU
         -T` |                                                           
      21 +| Variável                                    | Padrão         
         +         | Para que serve                                      
         +                                             | Demo            
         +                                  |                            
      22 +| ------------------------------------------- | ---------------
         +-------- | ----------------------------------------------------
         +-------------------------------------------- | ----------------
         +--------------------------------- |                            
      23 +| `PORT` / `HOST`                             | `3000` / `0.0.0
         +.0`      | Porta e interface da API                            
         +                                             |                 
         +                                  |                            
      24 +| `LOG_LEVEL`                                 | `info`         
         +         | Nível mínimo dos logs                               
         +                                             |                 
         +                                  |                            
      25 +| `TRACING_CONSOLE_EXPORTER`                  | `true`         
         +         | Imprime os spans no console                         
         +                                             | `false` → só os 
         +logs (o `traceId` continua neles) |                            
      26 +| `DATABASE_URL`                              | `.../casecellsh
         +op`      | Banco da API, do worker e dos scripts `db:*`        
         +                                             |                 
         +                                  |                            
      27 +| `TEST_DATABASE_URL`                         | `.../casecellsh
         +op_test` | Banco do `npm test`, **apagado e recriado** a cada e
         +xecução (o nome precisa terminar em `_test`) |                 
         +                                  |                            
      28 +| `CATALOG_CACHE_TTL_MS`                      | `30000`        
         +         | TTL do cache do catálogo                            
         +                                             |                 
         +                                  |                            
      29 +| `WORKER_POLL_INTERVAL_MS`                   | `1000`         
         +         | Intervalo entre os ciclos do worker                 
         +                                             |                 
         +                                  |                            
      30 +| `WORKER_BATCH_SIZE`                         | `10`           
         +         | Máximo de eventos por ciclo                         
         +                                             |                 
         +                                  |                            
      31 +| `WORKER_RETRY_DELAY_MS`                     | `5000`         
         +         | Espera antes de tentar de novo após uma falha no ERP
         +                                             | `500` → DLQ em p
         +oucos segundos                    |                            
      32 +| `ERP_TIMEOUT_MS`                            | `2000`         
         +         | Tempo máximo de espera pelo ERP                     
         +                                             |                 
         +                                  |                            
      33 +| `ERP_FAILURE_RATE`                          | `0.2`          
         +         | Proporção de falhas do ERP fake                     
         +                                             | `0` → tudo `FATU
         +RADO`; `1` → DLQ                  |                            
      34 +| `ERP_MIN_LATENCY_MS` / `ERP_MAX_LATENCY_MS` | `100` / `1500` 
         +         | Latência simulada do ERP fake                       
         +                                             | `2500` / `2500` 
         +→ `ERP_TIMEOUT`                   |                            
      35 
      36  As variáveis `ERP_FAILURE_RATE` e `ERP_*_LATENCY_MS` existem só
           por causa do ERP fake. Os cenários de [`http-requests-test/`](
          http-requests-test/README.md) já sobem a API com essas combinaç
          ões sozinhos.
      37 
     ...
      106 
      107  ## Contrato HTTP
      108 
      109 -| Rota | Sucesso | Erros |                                    
      110 -|---|---|---|                                                 
      111 -| `GET /products` | 200 `{ items: [{ productId, sku, name, pri
          -ceCents, available }] }` + `X-Cache` | 500 |                  
     … +76 lines (ctrl+o to expand)

⏺ Agora atualizo a Fase 6 do specs/PLANO.md.

  Searched for 1 pattern, read 1 file (ctrl+o to expand)

⏺ Update(specs/PLANO.md)
  ⎿  Added 1 line, removed 1 line
      216 
      217  ---
      218 
      219 -## Fase 6 — README                                            
      219 +## Fase 6 — README ✅                                         
      220 
      221  **Objetivo:** documentar como rodar, as decisões e a operação.
      222 

⏺ Update(specs/PLANO.md)
  ⎿  Added 13 lines, removed 1 line
      235  6. **Runbook da DLQ zera `outbox.attempts`:** o SQL que volta
           a linha para `PENDENTE` deve zerar `outbox.attempts` (senão a
           primeira nova falha a devolve à DLQ, tentativa 4 ≥ 3) e manter
            `orders.attempts` como histórico.
      236  7. **`total_cents` acima do `INTEGER`:** se a soma de quantida
           de × preço passa de 2.147.483.647, o INSERT falha e o checkout
            responde 500 em vez de 4xx (só com estoque suficiente, o que
           o seed não tem). Melhoria: validar o total antes de gravar (42
           2) ou usar `BIGINT`.
      237 
      238 -**Prompt:** `prompts/fase-6-readme.md`                        
      238 +**O que aconteceu:**                                          
      239 +- **Decisões tomadas antes de escrever** (perguntas e resposta
          +s na conversa, que não foi exportada):                        
      240 +  - `README.md` na raiz do repositório, em português, com as s
          +eções: resumo, variáveis de ambiente, como rodar, checklist da
          + Parte 1.B, contrato HTTP com exemplos `curl`, arquitetura (di
          +agrama Mermaid), decisões e trade-offs, observabilidade, opera
          +ção, testes e cenários, limitações, melhorias conhecidas e uso
          + de IA.                                                       
      241 +  - **Checklist da Parte 1.B:** só os 3 grupos do PDF (API, ca
          +che e contrato; observabilidade; concorrência, assíncrono e en
          +trega). Cada item tem ✅ e, logo abaixo, como foi atendido e a
          + simplificação, quando há.                                    
      242 +  - **Decisões:** uma linha por decisão, com link para o `DESI
          +GN.md`, mais uma linha com as mudanças em relação a ele.      
      243 +  - **Operação** (seção 10 do `DESIGN.md`): dashboard e os 2 a
          +lertas em tabelas PromQL, os alertas com a coluna "Primeira aç
          +ão", e o runbook da DLQ em 5 passos, com o SQL que zera `outbo
          +x.attempts` (TODO 6) e o aviso de que um timeout pode já estar
          + faturado (TODO 5).                                           
      244 +  - **"Como seguir um pedido":** saída real, encurtada, do cen
          +ário `08-erp-falhando-dlq` (logs e spans de `/tmp/casecellshop
          +-cenarios/08-erp-falhando-dlq.log`), sem subir a API no banco 
          +de dev.                                                       
      245 +  - **Limitações:** além das previstas, o evento com erro que 
          +não vem do ERP (TODO 1) e o backoff, inclusive após erro de ci
          +clo (TODO 2), já com a melhoria. Nos ids inteiros, a nota de q
          +ue, sem autenticação, dá para consultar qualquer pedido trocan
          +do o número.                                                  
      246 +  - **Melhorias conhecidas:** uma linha por TODO (problema → m
          +elhoria), só os que não estão em Limitações nem no runbook (TO
          +DOs 3, 4 e 7).                                                
      247 +  - **Variáveis de ambiente:** tabela resumida com link para o
          + `.env.example`; a coluna "Demo" tem só o valor que provoca o 
          +cenário.                                                      
      248 +  - **Testes:** uma linha por grupo, sem citar o número de tes
          +tes; os cenários de `http-requests-test/` numa frase com link 
          +para o README deles.                                          
      249 +  - **Prompts:** uma seção no README, sem `PROMPTS.md`, listan
          +do os arquivos de `prompts/`. O `fase-5-revisao.md` não foi ge
          +rado (esquecido), e a conversa desta fase não foi exportada.  
      250 +- **Validado:** README formatado pelo Prettier; `typecheck` e 
          +`npm test` sem mudanças. O `npm run lint` acusa erros que já e
          +xistiam nos scripts de `http-requests-test/`, que esta fase nã
          +o alterou.                                                    
      251 
      252  ---
      253 

  Ran 2 shell commands · 1 failed (ctrl+o to expand)

⏺ Terminei a Fase 6. O README.md está na raiz do projeto, e a Fase 6 do
  specs/PLANO.md está marcada como ✅, com "O que aconteceu" preenchido e sem a
  linha "Prompt:". Não alterei código.

  Verificação:
  - npm run typecheck e npm test passam (121 testes).
  - npm run lint acusa 39 erros, todos em 4 scripts de http-requests-test/
    (cenarios.mjs, 03-idempotencia.mjs, lib/ambiente.mjs, lib/contexto.mjs). Eu
    não mexi nesses arquivos, então os erros já vinham do commit dos cenários
    manuais. Se quiser, corrijo depois.
  - Formatei o README com o Prettier, que alinhou as tabelas. O PLANO.md já não
    estava no formato do Prettier antes desta fase e eu não o reformatei.

  Dois pontos em que o README difere do que foi combinado:
  - Espera após erro de ciclo: você pediu "espera 1 s fixo", mas no código o
    worker espera o próprio WORKER_POLL_INTERVAL_MS (1 s por padrão). Escrevi
    assim para ficar fiel ao código.
  - Repartição dos 7 TODOs, para não repetir:
    - os TODOs 1 e 2 ficaram só em Limitações, já com a melhoria;
    - os TODOs 5 e 6 ficaram só no runbook;
    - os TODOs 3, 4 e 7 ficaram em "Melhorias conhecidas".

  O que o README tem:
  - Saída real do cenário 08: usei os logs e spans do cenário 08 (9/9 ✅),
    encurtados. Os spans aparecem como uma árvore com o mesmo traceId, do POST 
    /checkout até o worker.process da 4ª tentativa, depois do reprocessamento.
  - Runbook da DLQ: o SQL zera outbox.attempts. Conferi no worker.ts: o limite
    de 3 tentativas usa outbox.attempts, então zerar devolve 3 novas tentativas.
    O cenário 08 reprocessa sem zerar, e por isso o pedido foi faturado na
    "tentativa 4".
  - Link para a Parte 1.A: aponta para o arquivo III. Desafio - Senior 
    (Backend).md. Ele e o PDF ainda estão fora do git; se não forem para o
    commit, o link quebra no GitHub.
  - Revisão crítica geral: não mexi nessa seção, que fica com você.

  Mudanças propostas no AGENTS.md

  1. Em "Leia antes de mudar algo": acrescentar:
  ▎ README.md: visão de uso, checklist da Parte 1.B, runbook da DLQ e 
  limitações. III. Desafio - Senior (Backend).md: enunciado e respostas da Parte
  1.A.
  2. Em "Não óbvio": acrescentar:
  ▎ O runbook da DLQ no README.md depende de outbox.attempts contar as 
  tentativas até a DLQ (o reprocessamento zera esse campo). Ao mudar retry, DLQ,
  métricas, variáveis de ambiente, rotas ou códigos de erro, atualize também o 
  README.md (contrato, tabela de variáveis, checklist, runbook e "Limitações").

  Aprova essas duas mudanças no AGENTS.md?

✻ Sautéed for 3m 40s · done 9:41 PM

❯ aprovado                                                                      

⏺ Update(AGENTS.md)
  ⎿  Added 2 lines
      11  - `specs/DESIGN.md`: decisões de arquitetura, contrato HTTP e f
          ora do escopo.
      12  - `specs/PLANO.md`: fases, o que já foi feito e mudanças em rel
          ação ao DESIGN.md.
      13    Se o código divergir do DESIGN.md, o PLANO.md registra o moti
          vo.
      14 +- `README.md`: visão de uso, checklist da Parte 1.B, runbook da
         + DLQ e limitações.                                             
      15 +- `III. Desafio - Senior (Backend).md`: enunciado do desafio e 
         +respostas da Parte 1.A.                                        
      16 
      17  ## Subir o projeto (dentro de `casecellshop/`)
      18  ```bash

⏺ Update(AGENTS.md)
  ⎿  Added 4 lines
      79    Nunca use o registry global do prom-client. Labels de rota us
          am o template (`/orders/:orderId/status`),
      80    nunca a URL com ids.
      81  - `TRACING_CONSOLE_EXPORTER=false` silencia os spans no console
           (o traceId continua nos logs).
      82 +- O runbook da DLQ no `README.md` depende de `outbox.attempts` 
         +contar as tentativas até a DLQ                                 
      83 +  (o reprocessamento zera esse campo). Ao mudar retry, DLQ, mét
         +ricas, variáveis de ambiente, rotas                            
      84 +  ou códigos de erro, atualize também o `README.md` (contrato, 
         +tabela de variáveis, checklist,                                
      85 +  runbook e "Limitações").                                     

⏺ Atualizei o AGENTS.md com as duas mudanças aprovadas:

  1. Em "Leia antes de mudar algo": entraram o README.md (uso, checklist da
     Parte 1.B, runbook da DLQ e limitações) e o III. Desafio - Senior 
     (Backend).md (enunciado do desafio e respostas da Parte 1.A).
  2. Em "Não óbvio": entrou a nota de que o runbook da DLQ depende de
     outbox.attempts e de que o README.md precisa ser atualizado quando mudarem
     retry, DLQ, métricas, variáveis de ambiente, rotas ou códigos de erro.

  Não fiz commit, como você pediu. Ficaram dois pontos em aberto:
  - Lint: o npm run lint continua acusando os 39 erros que já existiam nos
    scripts de http-requests-test/.
  - Arquivos fora do git: o III. Desafio - Senior (Backend).md e o PDF ainda não
    estão no git. O README e o AGENTS.md apontam para o .md, então ele precisa
    entrar no commit para o link funcionar no GitHub.

✻ Cooked for 9s · done 9:44 PM

※ recap: A Fase 6 está concluída: o README foi escrito, a Fase 6 do PLANO marcada como concluída e o AGENTS.md atualizado, sem commit. Próximo passo: incluir no commit o arquivo III. Desafio - Senior (Backend).md, para os links funcionarem no GitHub. (turn off recaps in /config)

❯ Para cada item da secao Checklist da Parte 1.B. Aponte para mim pelo menos um 
  link para o codio onde o respecitivo item esta implementado.                  
                                                                                
  Nao precisa mudar nada                                                        

  Searched for 5 patterns (ctrl+o to expand)

⏺ Abaixo estão os trechos de código de cada item do checklist. Não alterei
  nenhum arquivo.

  Back-end: API, cache e contrato

  ✅ GET /products com cache e TTL
  - Rota e header X-Cache: src/modules/catalog/routes.ts:17 e
    src/modules/catalog/routes.ts:44
  - Cache com uma única carga em andamento (anti-stampede):
    src/modules/catalog/cache.ts:28 e src/modules/catalog/cache.ts:37
  - invalidate() e o contador generation: src/modules/catalog/cache.ts:50
  - TTL na gravação: src/modules/catalog/cache.ts:61
  - Fallback STALE: src/modules/catalog/cache.ts:67
  - Invalidação após o COMMIT: src/app.ts:84

  ✅ POST /checkout responde 202 com orderId e status
  - Rota: src/modules/checkout/routes.ts:45
  - Header Location: src/modules/checkout/routes.ts:107
  - Transação, com COMMIT só quando o pedido é criado:
    src/modules/checkout/repository.ts:35 e
    src/modules/checkout/repository.ts:37

  ✅ GET /orders/{orderId}/status
  - Rota: src/modules/orders/routes.ts:32
  - Consulta: src/modules/orders/repository.ts:29

  ✅ OpenAPI com schemas de sucesso e erro
  - Registro do Swagger: src/app.ts:52
  - Swagger UI em /docs: src/app.ts:70
  - Schema único de erro ErrorResponse: src/shared/errors.ts:5
  - Schemas da rota de checkout: src/modules/checkout/routes.ts:12,
    src/modules/checkout/routes.ts:22 e src/modules/checkout/routes.ts:33

  Observabilidade

  ✅ Logs com correlationId e orderId
  - correlationId como id do request: src/shared/correlation-id.ts:10
  - traceId no logger do request: src/shared/http-observability.ts:70
  - Log checkout.accepted com orderId: src/modules/checkout/service.ts:90

  ✅ Métricas de cache e de checkout/fila
  - products_cache_total: src/shared/metrics.ts:61
  - checkout_total: src/shared/metrics.ts:67
  - worker_processed_total: src/shared/metrics.ts:73
  - erp_call_duration_seconds: src/shared/metrics.ts:79
  - outbox_events: src/shared/metrics.ts:117
  - outbox_oldest_pending_age_seconds: src/shared/metrics.ts:129

  ✅ Traces ligando request, cache, repositório e worker
  - Span HTTP: src/shared/http-observability.ts:56
  - catalog.list, catalog.cache e catalog.db: src/modules/catalog/service.ts:51,
    src/modules/catalog/service.ts:53 e src/modules/catalog/service.ts:30
  - checkout.create: src/modules/checkout/service.ts:52
  - traceparent gravado na outbox: src/modules/checkout/service.ts:59 e
    src/modules/checkout/repository.ts:124
  - checkout.reserve_stock: src/modules/checkout/repository.ts:146
  - worker.process continuando o trace da outbox:
    src/modules/worker/worker.ts:99 e src/modules/worker/worker.ts:105

  ✅ Dashboard, alertas e runbook no README
  - Esse item não está no código: fica na seção "Operação" do README.md.
  - As métricas que essa seção usa estão em src/shared/metrics.ts:54 a
    src/shared/metrics.ts:129.

  Concorrência, assíncrono e entrega

  ✅ Checkout não vende além do estoque
  - Baixa com atomic update (UPDATE ... WHERE available >= $2):
    src/modules/checkout/repository.ts:153

  ✅ Idempotência e worker que envia ao ERP
  - ON CONFLICT (idempotency_key) DO NOTHING:
    src/modules/checkout/repository.ts:63
  - Hash SHA-256 do body: src/modules/checkout/hash.ts:21
  - Worker lendo com FOR UPDATE SKIP LOCKED: src/modules/worker/repository.ts:30
  - Trava do pedido: src/modules/worker/repository.ts:38
  - Faturamento só de pedido pago (WHERE status = 'PAGO'):
    src/modules/worker/repository.ts:66
  - Chamada ao ERP com idempotencyKey = orderId:
    src/modules/worker/worker.ts:194
  - ERP fake com nota NF-<chave>: src/modules/erp/fake.ts:26

  ✅ Testes de regra de negócio, cache e concorrência
  - Cache, 20 chamadas simultâneas → 1 carga: tests/unit/cache.test.ts:51
  - Catálogo MISS → HIT: tests/integration/products.test.ts:18
  - Invalidação após checkout: tests/integration/checkout.test.ts:403
  - Idempotência, mesma chave e mesmo body:
    tests/integration/checkout.test.ts:338
  - Concorrência, 50 checkouts com estoque 5:
    tests/integration/checkout.test.ts:440
  - Falhas, retry e DLQ: tests/integration/worker.test.ts:110
  - Evento duplicado não fatura duas vezes: tests/integration/worker.test.ts:227
  - Trace do worker como filho do checkout:
    tests/integration/tracing.test.ts:214

  ✅ README com decisões, limitações, como rodar e prompts
  - Esse item também é documentação: README.md, seções "Decisões e trade-offs",
    "Limitações e simplificações", "Como rodar" e "Uso de IA e prompts".
  - Fontes do README: specs/DESIGN.md e prompts/.

✻ Baked for 32s · done 9:49 PM

❯ Ok atualiza os item no Readme com cada link especifico de cada item. Para     
  cada item adicione um bullet point com Link: url do arquivo                   

  Ran 1 shell command (ctrl+o to expand)

⏺ Bash(python3 - <<'EOF'
      import re…)  ⎿  12
     ### Back-end — API, cache e contrato
     … +92 lines (ctrl+o to expand)
  ⎿  Updated README.md +12
       68  - ✅ **`GET /products` retorna produtos e usa cache com TTL ou
            estratégia equivalente.**
       69    - **Como:** cache em memória com TTL de 30 s, single-flight
           contra o stampede, invalidação após o COMMIT de um checkout e
           header `X-Cache` (`HIT`/`MISS`/`STALE`).
       70    - **Simplificação:** um `Map` no processo em vez de Redis; c
           om várias instâncias, cada uma teria o seu cache.
       71 +  - **Link:** [rota e X-Cache](src/modules/catalog/routes.ts#L
          +17) · [single-flight](src/modules/catalog/cache.ts#L37) · [TTL
          +](src/modules/catalog/cache.ts#L61) · [fallback STALE](src/mod
          +ules/catalog/cache.ts#L67) · [invalidate()](src/modules/catalo
          +g/cache.ts#L50) · [invalidação após o COMMIT](src/app.ts#L84) 
       72  - ✅ **`POST /checkout` inicia uma compra e retorna 202 Accept
           ed com orderId/status.**
       73    - **Como:** grava pedido, itens, baixa de estoque e outbox n
           uma transação e responde `202 { orderId, status: "PAGO" }` com
            o header `Location`.
       74    - **Simplificação:** o pagamento está fora do escopo, então
           o pedido já nasce `PAGO`.
       75 +  - **Link:** [rota](src/modules/checkout/routes.ts#L45) · [he
          +ader Location](src/modules/checkout/routes.ts#L107) · [transaç
          +ão (BEGIN/COMMIT)](src/modules/checkout/repository.ts#L35)    
       76  - ✅ **`GET /orders/{orderId}/status` permite acompanhar o pro
           cessamento.**
       77    - **Como:** devolve `status` (`PAGO` → `FATURADO`), `attempt
           s`, `invoiceId` e as datas, atualizados pelo worker.
       78 +  - **Link:** [rota](src/modules/orders/routes.ts#L32) · [cons
          +ulta](src/modules/orders/repository.ts#L29)                   
       79  - ✅ **Há OpenAPI ou contrato equivalente com schemas de suces
           so e erro.**
       80    - **Como:** OpenAPI gerado dos schemas TypeBox (Swagger em `
           /docs`), com o componente `ErrorResponse` em todas as resposta
           s de erro.
       81 +  - **Link:** [registro do Swagger](src/app.ts#L52) · [Swagger
          + UI em /docs](src/app.ts#L70) · [ErrorResponse](src/shared/err
          +ors.ts#L5) · [schemas do checkout](src/modules/checkout/routes
          +.ts#L12)                                                      
       82 
       83  ### Observabilidade
       84 
       85  - ✅ **Logs estruturados incluem correlationId/requestId e ord
           erId quando existir.**
       86    - **Como:** logs pino em JSON com `event`, `correlationId`,
           `traceId` e `orderId`; o `correlationId` é salvo na outbox e r
           epetido nos logs do worker.
       87 +  - **Link:** [correlationId](src/shared/correlation-id.ts#L10
          +) · [traceId no log do request](src/shared/http-observability.
          +ts#L70) · [checkout.accepted com orderId](src/modules/checkout
          +/service.ts#L90)                                              
       88  - ✅ **Há métricas relevantes, incluindo cache hit/miss e proc
           essamento de checkout/fila.**
       89    - **Como:** prom-client em `/metrics` com latência HTTP, cac
           he, checkouts por resultado, outbox (pendentes, DLQ, idade), w
           orker e ERP.
       90 +  - **Link:** [products_cache_total](src/shared/metrics.ts#L61
          +) · [checkout_total](src/shared/metrics.ts#L67) · [worker_proc
          +essed_total](src/shared/metrics.ts#L73) · [erp_call_duration_s
          +econds](src/shared/metrics.ts#L79) · [outbox_events](src/share
          +d/metrics.ts#L117) · [outbox_oldest_pending_age_seconds](src/s
          +hared/metrics.ts#L129)                                        
       91  - ✅ **Há trace/span real ou stub justificado ligando request,
            cache, repo fake e worker.**
       92    - **Como:** spans OpenTelemetry reais; o `traceparent` do ch
           eckout vai na outbox e o worker continua o mesmo trace até o E
           RP.
       93    - **Simplificação:** os spans são impressos no console (sem
           coletor), e o span HTTP é criado à mão, sem instrumentação aut
           omática.
       94 +  - **Link:** [span HTTP](src/shared/http-observability.ts#L56
          +) · [catalog.list/cache/db](src/modules/catalog/service.ts#L51
          +) · [checkout.create](src/modules/checkout/service.ts#L52) · [
          +traceparent na outbox](src/modules/checkout/repository.ts#L124
          +) · [checkout.reserve_stock](src/modules/checkout/repository.t
          +s#L146) · [worker.process filho do traceparent](src/modules/wo
          +rker/worker.ts#L99)                                           
       95  - ✅ **README inclui exemplo de dashboard, alerta ou runbook p
           ara Datadog ou equivalente.**
       96    - **Como:** dashboard e alertas em PromQL e o runbook da DLQ
           , na seção [Operação](#operação).
       97    - **Simplificação:** só a documentação; não há Prometheus, G
           rafana nem Datadog configurados.
       98 +  - **Link:** [Operação](#operação) · [métricas usadas](src/sh
          +ared/metrics.ts#L54)                                          
       99 
      100  ### Concorrência, assíncrono e entrega
      101 
      102  - ✅ **Checkout evita venda além do estoque usando atomic upda
           te, lock, reserva ou simulação coerente.**
      103    - **Como:** `UPDATE stock ... WHERE available >= $qty` no Po
           stgres, item a item em ordem de `productId`; sem linha atualiz
           ada → ROLLBACK e 409.
      104    - **Simplificação:** baixa definitiva em vez de reserva com
           prazo, porque sem pagamento não há espera a cobrir.
      105 +  - **Link:** [atomic update da baixa de estoque](src/modules/
          +checkout/repository.ts#L153)                                  
      106  - ✅ **Há idempotência simples para retries ou duplo clique e
           worker simulando envio ao ERP.**
      107    - **Como:** `Idempotency-Key` única com hash do body; o work
           er lê a outbox com `SKIP LOCKED`, só fatura pedido `PAGO` e ch
           ama o ERP fake com `idempotencyKey = orderId`.
     … +11 lines (ctrl+o to expand)

⏺ Bash(sed -i '' 's/\[ERP fake (NF-<chave>)\]/[ERP fake (NF-orderId)]/'
      README.md && grep -c "NF-orderId" README.md && npx prettier --check
      README.md)
  ⎿  1
     Checking formatting...
     All matched files use Prettier code style!
  ⎿  Updated README.md +1 -1
      106  - ✅ **Há idempotência simples para retries ou duplo clique e
           worker simulando envio ao ERP.**
      107    - **Como:** `Idempotency-Key` única com hash do body; o work
           er lê a outbox com `SKIP LOCKED`, só fatura pedido `PAGO` e ch
           ama o ERP fake com `idempotencyKey = orderId`.
      108    - **Simplificação:** a própria tabela `outbox` faz o papel d
           a fila, e o worker roda no processo da API.
      109 -  - **Link:** [ON CONFLICT da Idempotency-Key](src/modules/che
          -ckout/repository.ts#L63) · [hash SHA-256 do body](src/modules/
          -checkout/hash.ts#L21) · [FOR UPDATE SKIP LOCKED](src/modules/w
          -orker/repository.ts#L30) · [trava do pedido](src/modules/worke
          -r/repository.ts#L38) · [WHERE status = 'PAGO'](src/modules/wor
          -ker/repository.ts#L66) · [idempotencyKey = orderId](src/module
          -s/worker/worker.ts#L194) · [ERP fake (NF-<chave>)](src/modules
          -/erp/fake.ts#L26)                                             
      109 +  - **Link:** [ON CONFLICT da Idempotency-Key](src/modules/che
          +ckout/repository.ts#L63) · [hash SHA-256 do body](src/modules/
          +checkout/hash.ts#L21) · [FOR UPDATE SKIP LOCKED](src/modules/w
          +orker/repository.ts#L30) · [trava do pedido](src/modules/worke
          +r/repository.ts#L38) · [WHERE status = 'PAGO'](src/modules/wor
          +ker/repository.ts#L66) · [idempotencyKey = orderId](src/module
          +s/worker/worker.ts#L194) · [ERP fake (NF-orderId)](src/modules
          +/erp/fake.ts#L26)                                             
      110  - ✅ **Testes automatizados cobrem regra de negócio, cache e c
           oncorrência.**
      111    - **Como:** Vitest contra um Postgres real (sem mock de banc
           o), incluindo compras simultâneas e workers concorrentes; ver
           [Testes](#testes-e-cenários-de-ponta-a-ponta).
      112    - **Link:** [20 chamadas → 1 carga](tests/unit/cache.test.ts
           #L51) · [MISS → HIT](tests/integration/products.test.ts#L18) ·
            [invalidação após checkout](tests/integration/checkout.test.t
           s#L403) · [idempotência](tests/integration/checkout.test.ts#L3
           38) · [50 checkouts simultâneos](tests/integration/checkout.te
           st.ts#L440) · [retry e DLQ](tests/integration/worker.test.ts#L
           110) · [evento duplicado](tests/integration/worker.test.ts#L22
           7) · [trace do worker](tests/integration/tracing.test.ts#L214)

⏺ Os 12 itens do checklist no README.md agora têm um bullet Link: logo abaixo de
  "Como" e "Simplificação". Cada link tem um nome curto e aponta para o arquivo
  e a linha, por exemplo [TTL](src/modules/catalog/cache.ts#L61).

  - Links relativos: abrem direto na linha certa no GitHub e também funcionam
    localmente.
  - Itens de documentação: os dois itens que tratam do próprio README apontam
    para as seções dele, para o specs/DESIGN.md e para a pasta prompts/.
  - Ajuste de texto: troquei o nome de um link de NF-<chave> para NF-orderId,
    porque o GitHub interpretaria <chave> como tag HTML e o esconderia.
  - Formatação: o README continua no formato do Prettier.

  Cuidado: os links apontam para números de linha fixos. Se algum desses
  arquivos mudar, os links podem passar a cair na linha errada e precisam ser
  conferidos de novo.

✻ Brewed for 28s · done 9:51 PM

※ recap: A Fase 6 está concluída: README, PLANO e AGENTS.md atualizados, e cada item do checklist da Parte 1.B ganhou links para as linhas de código. Falta você decidir se colocamos o `III. Desafio - Senior (Backend).md` no git, porque o README aponta para ele. (turn off recaps in /config)