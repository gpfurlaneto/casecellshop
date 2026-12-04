# Desafio Técnico CaseCellShop

## *Nível Sênior | Backend*

*Empresa fictícia. Caso usado exclusivamente para fins de avaliação técnica.*

**CaseCellShop | Documento do Candidato**

---

## Resumo rápido

- **Formato:** perguntas conceituais + mini-tarefa prática backend.
- **Objetivo:** avaliar profundidade em backend, cache, observabilidade, concorrência, resiliência e uso crítico de IA.
- **Uso de IA:** permitido e encorajado. Como sênior, direcione a IA com critério, revise respostas e registre prompts relevantes.
- **Entrega:** respostas conceituais + repositório GitHub público + README + PROMPTS.md, quando aplicável. Priorize uma entrega clara e executável.
- **Stack preferencial:** Node.js + TypeScript no back-end, por aderência ao ambiente técnico esperado.
- **Se preferir usar outra stack:** tudo bem. Explique brevemente a escolha no README e garanta que o projeto seja simples de executar.
- **Serviços de apoio:** use recursos locais/simulados: dados em memória, banco local, Redis/fila local, Docker Compose, LocalStack ou mocks. Datadog é referência conceitual; conta real não é exigida.

## Critérios de Avaliação

**Importante — Método de Correção:**

Serão considerados principalmente:

- análise de causa raiz, riscos e trade-offs;
- cache: TTL, invalidação, fallback e cache stampede;
- observabilidade: logs, métricas, traces, SLO, alertas e runbooks;
- consistência, idempotência e concorrência no checkout;
- resiliência assíncrona: retry, DLQ e reconciliação;
- testes, contrato de API, implementação e uso responsável de IA.

---

## Bem-vindo

Bem-vindo(a) ao desafio técnico sênior da CaseCellShop. O objetivo deste teste é avaliar profundidade técnica, visão sistêmica e maturidade arquitetural. Esperamos que você raciocine sobre garantias do sistema, antecipe modos de falha e proponha estratégias de mitigação com instrumentação adequada.

## Contexto do case

Você foi contratado(a) como Desenvolvedor(a) Sênior Backend na CaseCellShop, uma empresa varejista focada na venda de capinhas para celular. A empresa está passando por hipercrescimento: o que antes eram milhares de acessos diários na loja virtual, hoje se transformaram em milhões.

## Arquitetura atual

| Componente | Descrição |
|---|---|
| **ERP Central** | Monolito que gerencia estoque, faturamento, financeiro e contábil. É o coração da empresa. |
| **Loja Virtual** | E-commerce que consome produtos, preços e estoque diretamente do ERP via API REST síncrona. |
| **Banco de Dados** | ERP utiliza MySQL. Temos acesso de leitura, mas não podemos alterar rotinas, tabelas ou código interno do ERP. |
| **Infraestrutura** | Tudo hospedado em datacenter próprio, com intenção de evoluir para serviços mais escaláveis. |
| **Monitoramento** | Alertas básicos de performance, com pouca rastreabilidade por pedido, produto ou requisição. |

## Os 3 problemas identificados

Com o aumento drástico de acessos, três ofensores principais foram identificados:

**01 | Performance da vitrine**
A vitrine consulta o ERP a cada acesso e fica lenta. O negócio precisa reduzir latência sem exibir preço ou disponibilidade incorretos.

**02 | Consistência de estoque**
Clientes compram o mesmo item sem estoque. A solução precisa impedir overselling.

**03 | Resiliência do checkout**
A API do ERP demora para faturar o pedido. A jornada precisa tolerar timeout, retry e processamento assíncrono sem perder rastreabilidade.

---

# Parte 1.A — Perguntas Conceituais

*Orientação: responda em texto, tópicos ou diagramas simples. Não precisa escrever código nesta parte.*

## Pergunta 1 — Diagnóstico, trade-offs e arquitetura alvo

Para cada um dos 3 problemas identificados:

### Problema 1: Performance da vitrine

#### ● O que você acredita estar causando o problema na raiz, não apenas o sintoma?

A causa raiz do problema me parece ser essa busca por produtos/preços/disponibilidade via api a cada request do usuário, pois a loja é totalmente dependente de um ERP (que é legado e transacional e que não pode ser alterado), apenas para ler um dado que tem muito menos escritas em proporção aos milhões de leituras, pagando com latência para exibir um dado com preço e disponibilidade corretos (no momento da exibição).

Mesmo resolvendo a latência, teríamos outra questão: não há informações sobre se o app está preparado para escalar. Portanto, em um datacenter próprio, toda melhoria de escalabilidade dependeria da implementação própria de soluções (exemplo: controlar o número de instâncias, balanceamento de carga etc.). Reduzir o acoplamento da loja ao ERP e migrar para cloud facilitariam escalar o app.

#### ● Qual é o impacto para o cliente, para o negócio e para a operação?

**Cliente:** Lentidão no carregamento, frustração em termos de UX, requests lentas retornam timeout ao usuário, impossibilitando a visualização do produto

**Negócio:** Impacto direto nas vendas, já que um cliente frustrado desiste da compra; ou, mesmo que não desista, não consegue encontrar o produto, como uma request que dá timeout. Esse problema pode ser ainda maior em períodos de pico, como a Black Friday.

**Operação:** Alertas por erros de request; envolvimento do time para corrigir problemas devido ao servidor do app da loja estar sobrecarregado de requests, o que dificulta entender o que pode estar falhando. A sobrecarga no app da loja também pode afetar o ERP (impactando faturamento, financeiro etc.), já que a loja depende totalmente dele e faz acessos ilimitados à API do ERP. O datacenter próprio também exige um time com mais especialidades para cuidar não só do desenvolvimento e da manutenção, mas também da infraestrutura física.

#### ● Compare 2 ou 3 caminhos de solução, considerando custo, complexidade, latência, consistência e esforço operacional.

**Alternativa 1:** Adicionar uma camada de cache (entre a loja e o ERP); esse cache seria o Redis localmente no datacenter. O ERP ainda seria a source of truth; os dados ainda seriam buscados do ERP via API, mas ficariam cacheados. O cache expiraria com um TTL que dependeria de um estudo mais amplo; seria preciso saber com que frequência esses dados são atualizados.

Nota: nesse caso o estoque também estaria armazenado no cache, precisando portanto de um TTL ainda menor que o dos demais dados. Isso dependeria de como estoque é disponibilizado via API.

- **Custo:** Baixo: apenas redis e mudança pequena na loja
- **Complexidade:** Baixa/Média: single-flight contra o stampede
- **Latência:** Baixa quando presente no cache. Alta quando ausente no cache (acesso síncrono no ERP)
- **Consistência:** Baixa: produto com TTL maior; preço e disponibilidade com TTL curto (ex.: 10 s), ainda sem garantia, porque a loja não sabe das mudanças no ERP.
- **Esforço operacional:** Baixa: manter o Redis + monitorar a taxa de acerto e o TTL. Risco: com redis fora do ar o tráfego volta todo ao ERP.

**Alternativa 2:** A loja online poderia ter uma rotina automática (um worker) para buscar dados do ERP via API. O worker salvaria os produtos no banco de dados do app da loja. Esse worker rodaria de tempos em tempos para verificar os dados atualizados no último ciclo e trazer para a base da loja apenas os produtos atualizados, além de informações de estoque separadas.

O intervalo de tempo dependeria de um estudo da frequência de atualização dos dados, bem como de quais dados deveriam ser consultados com mais frequência para atualização, por exemplo, preço, descrição, nome etc.

Os dados de estoque, por mudarem com mais frequência, são mais críticos e merecem uma estrutura de tabelas dedicada, talvez até um worker dedicado.

O worker de coleta de dados seria responsável por ler/atualizar/detectar e remover dados.

Esta solução dependeria da API do ERP, pois precisaríamos saber se ela tem alguma consulta que retorne apenas os dados atualizados em um determinado período.

Se a API não disponibilizar um filtro por data de atualização, poderíamos pesquisar direto na base, talvez até em uma réplica, para não onerar a base principal. Porém, depender de sql na base de dados seria um acoplamento ainda maior.

Essa alternativa também poderia usar um cache (Redis no datacenter), evitando acesso constante à base da loja. E a cada vez que atualizasse a base com pull de dados, invalidaria os caches com TTL menor para informação de estoque.

Ponto extra: Com uma base de dados Postgres, poderíamos usar full-text search para ajudar nas pesquisas.

- **Custo:** Médio: Postgres e worker além do Redis, mas sem fila nem CDC
- **Complexidade:** Média: workers de sincronização incremental + detecção de remoções; mais simples que a fila e o CDC
- **Latência:** Baixa nos dois casos: acerto no Redis; erro no Postgres local, sem o ERP no caminho
- **Consistência:** Média: atraso de até um ciclo do worker; se o worker parar, os dados ficam desatualizados até ele voltar (exige alerta)
- **Esforço operacional:** Médio: manter Postgres, workers e Redis + monitorar a execução e a última sincronização; a falha do worker é silenciosa, então o alerta é essencial

**Alternativa 3:** A loja usa uma base de dados Postgres, e os dados são sincronizados do ERP para a base da loja por meio de eventos.

Esta alternativa pressupõe um acordo com o administrador da base de dados do ERP, pois exigiria habilitar recursos. Isto não alteraria em nada o funcionamento do ERP, porém necessitaria a base de dados dar suporte a esta solução, como habilitar o binlog com formato específico, e uma conexão extra para uma ferramenta como Debezium que precisa de permissão de replicação (<https://debezium.io>)

O banco de dados Mysql (banco do ERP) possui o binlog, que registra as operações executadas no banco. A partir desse log, uma ferramenta como o Debezium Server captura essas alterações e emite eventos com informações (de criação/edição/remoção de dados) para uma fila de mensagens (RabbitMQ). A partir desses eventos, um consumer (com controle de idempotência) identifica o tipo de dado alterado e carrega os dados da entidade alterada via API, ou os remove, em casos de remoção.

O consumo de informações via API continuaria existindo, mas garantiria menor acoplamento, por não precisar interpretar dados da base que estariam suscetíveis a migrations; e o volume de informações alteradas não seria tão grande, o que não comprometeria essa estrutura.

Estratégias de retry e reconciliation: No RabbitMQ seriam configurados número de tentativas para retries e em caso de falhas uma DLQ. E seria criado também um job separado, agendado para executar a reconciliação e garantir que mesmo com falhas no processo, os dados sejam corrigidos.

Os dados na base da loja também seriam estruturados de maneira separada, com tabelas para controle de produtos separados do controle de disponibilidade.

Essa alternativa também poderia usar um cache (Redis no datacenter), evitando acesso constante à base do app da loja. E a cada vez que um consumer atualizasse determinada informação, o cache específico seria invalidado.

Esta solução viabilizaria a migração mais apropriada para hospedar essa estrutura na cloud, pois a comunicação entre o ERP e a loja passaria a ser executada em segundo plano, sem necessidade do usuário esperar por ela.

Ponto extra: Com uma base de dados Postgres, poderíamos usar full-text search para ajudar na busca.

- **Custo:** Alto: tudo da alternativa 2 + RabbitMQ, Debezium + acordo com o DBA; a fila é reaproveitada no checkout
- **Complexidade:** Alta: fila, Debezium, retry e DLQ + idempotência e reconciliação
- **Latência:** Baixa: igual à alternativa 2, sem o ERP no caminho
- **Consistência:** Alta: a mudança chega em segundos por evento; em caso de falha, retry, DLQ e reconciliação (no pior caso, o intervalo da reconciliação)
- **Esforço operacional:** Alto: **operar fila, Debezium, DLQ e reconciliação + monitorar o atraso do CDC e as mensagens na DLQ; depende do DBA para a retenção do binlog**

**Comparativo de alternativas para melhoria de performance da vitrine:**

| Critério | Alternativa 1 | Alternativa 2 | Alternativa 3 |
|---|---|---|---|
| **Custo** | Baixo | Médio | Alto |
| **Complexidade** | Baixa a Média | Média | Alta |
| **Latência** | Baixa (acerto) e Alta (erro) | Baixa | Baixa |
| **Consistência** | Baixa | Média | Alta |
| **Esforço operacional** | Baixo | Médio | Alto |

### Problema 2: Consistência de estoque

#### ● O que você acredita estar causando o problema na raiz, não apenas o sintoma?

A causa raiz me parece ser a forma como a compra é feita: a loja consulta o estoque no ERP primeiro e só depois cria o pedido, em dois passos separados. Se dois clientes tentam comprar a última unidade ao mesmo tempo, os dois veem "1 em estoque" e os dois conseguem criar o pedido, porque nada segura aquela unidade entre a consulta e a compra.

#### ● Qual é o impacto para o cliente, para o negócio e para a operação?

**Cliente:** Só percebe o problema quando o produto não chega e, aí, precisa pedir o cancelamento ou esperar a loja cancelar. O estorno ainda pode demorar. É uma experiência frustrante, e a chance de o cliente não voltar é grande.

**Negócio:** Cancelamento das compras e estorno dos valores, além das taxas de pagamento e do frete já contratado, que não voltam; Reputação negativa e avaliações ruins; Risco de ações com base no Código de; Defesa do Consumidor; O problema aumenta muito em épocas de pico, como a Black Friday.

**Operação:** Coordenar os cancelamentos; Lidar com as reclamações dos clientes; Dificuldade para descobrir por que a mesma unidade foi vendida duas vezes; Correção manual dos dados no ERP.

#### ● Compare 2 ou 3 caminhos de solução, considerando custo, complexidade, latência, consistência e esforço operacional.

**Alternativa 1:** Usar uma trava distribuída no Redis por produto. Antes de consultar o estoque e criar o pedido no ERP, a loja tentaria pegar uma trava para aquele produto (ex.: `SET lock:<sku> NX EX 10`). Só a requisição que conseguisse a trava seguiria com a compra; as outras do mesmo produto teriam que esperar ou receberiam um erro para tentar de novo. A trava teria um tempo de expiração, para não ficar presa caso algo falhe no meio do processo.

O ERP continuaria sendo a fonte do estoque, consultado via API como hoje, sem necessidade de um banco de estoque na loja.

Nota: a trava ficaria presa durante as chamadas ao ERP, que são lentas, então compras do mesmo produto acabariam fazendo fila. Se o Redis reiniciar ou cair, as travas se perdem, e seria preciso decidir se a loja bloqueia as compras ou segue sem trava. O ideal seria usar uma instância do Redis separada da usada no cache. Essa solução também não cobre vendas feitas por outros canais direto no ERP.

- **Custo:** Baixo: uma instância extra do Redis só para as travas e pouca mudança na loja.
- **Complexidade:** Média: o código é simples, mas a trava pode expirar antes de o ERP responder, e aí outra compra entra no meio.
- **Latência:** Alta: a trava é rápida e evita a venda duplicada, mas a confirmação do estoque ainda depende do ERP, que é lento.
- **Consistência:** Médio: lê o estoque direto do ERP + frágil se a trava expirar ou o Redis cair
- **Esforço operacional:** Médio: mais uma instância do Redis para manter, e o tempo da trava precisa ser ajustado conforme a lentidão do ERP.

**Alternativa 2:** Controlar o estoque no banco da loja (Postgres), com o estoque sincronizado a partir do ERP, como na solução do problema 1. A baixa seria feita com um update condicional, verificando e descontando na mesma operação (ex.: `UPDATE estoque SET quantidade = quantidade - 1 WHERE sku = ? AND quantidade >= 1`). Se nenhuma linha for afetada, não há estoque, e a compra é recusada na hora.

Nesse caso, quem decide a compra é sempre o Postgres. O Redis continuaria sendo usado só para exibir a disponibilidade na vitrine, e o cache daquele produto seria invalidado a cada baixa.

Nota: a solução depende de o estoque sincronizado estar correto. Vendas feitas por outros canais direto no ERP podem fazer a loja vender algo que já não existe, sendo necessária a reconciliação com o ERP. Se o ERP recusar o pedido depois, a unidade é devolvida ao estoque da loja, o pedido é cancelado e o cliente é avisado.

- **Custo:** Baixo: reaproveita o Postgres do problema 1; só exige a lógica do update condicional.
- **Complexidade:** Baixa: um UPDATE para a baixa e outro para devolver a unidade se o ERP recusar; o banco garante a atomicidade.
- **Latência:** Baixa: a decisão é um UPDATE no Postgres local, sem o ERP no caminho; as esperas por produto duram milissegundos.
- **Consistência:** Média/Alta: atômica e durável dentro da loja; vendas por outros canais no ERP ainda podem gerar divergência, corrigida pela devolução e pela reconciliação.
- **Esforço operacional:** Baixa/Média: sem peças novas; exige monitorar as recusas do ERP e as divergências da reconciliação.

**Alternativa 3:** Reserva de estoque com prazo, como uma evolução da alternativa 2. No momento da compra, a loja reservaria a unidade no Postgres, com o mesmo update condicional, e essa reserva teria um prazo de validade (ex.: 15 minutos). Se a compra fosse concluída dentro do prazo, a reserva viraria uma baixa definitiva. Se não fosse, um job agendado liberaria a unidade de volta para o estoque.

Como a loja já tem uma etapa de pagamento, em que o cliente pode desistir ou o pagamento pode não ser confirmado (como em Pix e boleto), a reserva evita que uma unidade fique presa num pedido que não vai se concretizar.

Nota geral: as alternativas focam em impedir o overselling. O envio do pedido ao ERP (faturamento), com sua lentidão e possíveis falhas, é tratado no problema 3. Na alternativa 1, esse envio continua síncrono, dentro da trava.

- **Custo:** Médio: tudo da alternativa 2, mais um job para liberar as reservas vencidas e o controle de prazo.
- **Complexidade:** Média/Alta: controle de estados da reserva e cuidado com a corrida entre confirmar e expirar a mesma reserva.
- **Latência:** Baixa: igual à alternativa 2; a reserva é um UPDATE local, e o job roda em segundo plano.
- **Consistência:** Média/Alta: mesma garantia da alternativa 2, com liberação automática das reservas abandonadas; vendas por outros canais ainda podem gerar divergência.
- **Esforço operacional:** Média/Alta: tudo da alternativa 2, mais monitorar o job de expiração, já que uma falha dele prende o estoque em silêncio.

**Comparativo de alternativas para melhoria de consistência de estoque:**

| Critério | Alternativa 1 | Alternativa 2 | Alternativa 3 |
|---|---|---|---|
| **Custo** | Baixo | Baixo | Médio |
| **Complexidade** | Média | Baixa | Média/Alta |
| **Latência** | Alta | Baixa | Baixa |
| **Consistência** | Média | Média/Alta | Média/Alta |
| **Esforço operacional** | Médio | Baixo/Médio | Média/Alta |

### Problema 3: Resiliência do checkout

#### ● O que você acredita estar causando o problema na raiz, não apenas o sintoma?

A causa raiz é o checkout depender do faturamento no ERP de forma síncrona: a loja chama a API, o ERP demora para faturar, e o cliente fica esperando. Com muitos acessos, as requisições vão se acumulando presas esperando o ERP, e começam os timeouts e a sobrecarga no servidor.

O timeout é o ponto mais crítico, porque a loja desiste de esperar sem saber se o ERP faturou ou não. Se ela tenta de novo, ou o cliente clica outra vez, o pedido pode ser duplicado, já que não há nada que identifique que é o mesmo pedido. E, se algo falha no meio, o pedido pode simplesmente se perder, porque ele só existe no ERP.

No fim, ou o pedido acontece ou não, não existe um fluxo com etapas. Sem isso, não tem como acompanhar em que ponto o pedido está nem investigar quando algo dá errado.

#### ● Qual é o impacto para o cliente, para o negócio e para a operação?

**Cliente:** Tela carregando sem fim ou erro na hora de finalizar a compra; Fica sem saber se a compra foi concluída, e pode tentar de novo e acabar gerando uma segunda compra; Se for cobrado duas vezes, precisa pedir reembolso; É uma experiência frustrante, com grande risco de o cliente não voltar.

**Negócio:** Vendas perdidas no momento mais importante da jornada, quando o cliente já decidiu comprar; Pedidos duplicados, gerando insatisfação, estornos e retrabalho para desfazer; A situação piora nos momentos de pico, como a Black Friday;

**Operação:** Dificuldade para identificar compras duplicadas, que precisam ser resolvidas manualmente; Muito tempo gasto para descobrir os problemas, pela falta de rastreabilidade; O volume alto de pedidos também pode sobrecarregar o ERP e afetar outras áreas que dependem dele, como faturamento e financeiro;

#### ● Compare 2 ou 3 caminhos de solução, considerando custo, complexidade, latência, consistência e esforço operacional.

**Alternativa 1:** Manter o checkout síncrono, mas proteger melhor a chamada ao ERP. A loja definiria um tempo máximo de espera (timeout) e, em caso de falha, tentaria de novo algumas vezes, com um intervalo crescente entre as tentativas (retry com backoff). Cada pedido seria enviado com uma chave única (idempotency key), para que o ERP não crie dois pedidos se a mesma compra for enviada duas vezes. Também teria um circuit breaker: se o ERP começar a falhar muito, a loja para de chamá-lo por um tempo, em vez de sobrecarregá-lo ainda mais.

Nota: é a solução mais simples, mas o cliente continua esperando o ERP faturar. Se der timeout, a loja ainda fica sem saber se o pedido foi faturado. A chave de idempotência só funciona se a API do ERP aceitar esse tipo de controle.

- **Custo:** Baixo: sem peças novas; timeout, retry e circuit breaker já existem em bibliotecas prontas.
- **Complexidade:** Média: bibliotecas prontas ajudam, mas é preciso calibrar timeout e tentativas sem aumentar a espera do cliente, e tratar o pedido quando o ERP não responde.
- **Latência:** Alta: o cliente continua esperando o ERP faturar, e cada nova tentativa aumenta essa espera.
- **Consistência:** Baixa: o timeout ainda deixa o pedido em estado desconhecido, e evitar duplicidade depende de o ERP aceitar a idempotency key.
- **Esforço operacional:** Médio: sem peças novas, mas os pedidos com timeout ainda precisam ser verificados manualmente.

**Alternativa 2:** Tornar o checkout assíncrono com uma fila. Quando o cliente clica em finalizar a compra, a loja primeiro reserva a unidade no estoque (problema 2). Se conseguir, salva o pedido no próprio banco (Postgres) com status `AGUARDANDO_PAGAMENTO` e responde na hora com 202 Accepted e o número do pedido. Quando o gateway confirma o pagamento, o pedido passa para `PAGO`, a loja publica uma mensagem no RabbitMQ, e um worker consome a fila e envia o pedido ao ERP, com retry em caso de falha e DLQ quando as tentativas se esgotarem. Se o pagamento for recusado ou não acontecer no prazo, o pedido é cancelado e a reserva é liberada. O cliente acompanha o andamento pelo status do pedido (`AGUARDANDO_PAGAMENTO`, `PAGO`, `FATURADO`, `CANCELADO`), e cada pedido tem um identificador para ser rastreado em todas as etapas.

Nota: atualizar o pedido no banco e publicar na fila são duas operações separadas. Se uma funcionar e a outra falhar, podemos ter um pedido pago que nunca vai para o ERP ou uma mensagem para um pedido que não existe.

- **Custo:** Médio: reaproveita o Postgres e o RabbitMQ; o custo maior está no desenvolvimento do fluxo assíncrono (status do pedido, worker, retry e DLQ).
- **Complexidade:** Média/Alta: fluxo assíncrono com estados do pedido, retry, DLQ e idempotência no worker, além do risco de inconsistência entre o banco e a fila.
- **Latência:** Baixa: o cliente recebe o 202 assim que o pedido é salvo; o pagamento e o faturamento no ERP acontecem em segundo plano.
- **Consistência:** Média: o pedido fica salvo com status e o retry evita perdas, mas uma falha entre o banco e a fila pode deixar um pedido pago sem envio.
- **Esforço operacional:** Alto: manter a fila e o worker, tratar a DLQ e monitorar pedidos parados sem avançar de status.

**Alternativa 3:** Igual à alternativa 2, mas usando uma tabela de outbox no banco da loja. Quando o pagamento é confirmado, em vez de publicar direto na fila, a loja atualiza o pedido para `PAGO` e grava um registro na tabela outbox na mesma transação, então ou os dois são salvos, ou nenhum. Um processo separado lê a outbox e publica as mensagens no RabbitMQ. A partir daí, o fluxo é o mesmo: worker, retry, DLQ e status do pedido. Quando o ERP fatura, a reserva vira baixa definitiva.

Nota: resolve o problema de pedido ou mensagem perdidos da alternativa 2, mas adiciona mais um processo para manter. Como a mesma mensagem pode ser publicada mais de uma vez, o worker precisa ser idempotente, por exemplo verificando se o pedido já foi enviado ao ERP antes de enviar de novo.

- **Custo:** Médio: igual à alternativa 2, mais uma tabela outbox no mesmo Postgres e um processo leve para publicar as mensagens.
- **Complexidade:** Média/Alta: tudo da alternativa 2, mais a gravação do pedido e da outbox na mesma transação e o processo de publicação.
- **Latência:** Baixa: o cliente recebe o 202 assim que o pedido e a outbox são salvos; a publicação na fila acontece em segundo plano.
- **Consistência:** Alta: o pedido e a mensagem são salvos na mesma transação, então nenhum se perde; duplicidades são tratadas pela idempotência do worker.
- **Esforço operacional:** Alto: tudo da alternativa 2, mais monitorar e limpar a tabela outbox; em compensação, deixa de ser preciso caçar pedidos fantasma.

**Comparativo de alternativas para melhoria de resiliência do checkout:**

| Critério | Alternativa 1 | Alternativa 2 | Alternativa 3 |
|---|---|---|---|
| **Custo** | Baixo | Médio | Médio |
| **Complexidade** | Média | Média/Alta | Média/Alta |
| **Latência** | Alta | Baixa | Baixa |
| **Consistência** | Baixa | Média | Alta |
| **Esforço operacional** | Média | Alto | Alto |

### Inclua uma visão de arquitetura para 30 a 90 dias, citando cache, fila, banco próprio da loja, workers, sincronização, observabilidade e reconciliação com o ERP.

#### Visão de arquitetura 30–90 dias

Antes de mudar qualquer coisa, mediria como a loja está hoje (latência da vitrine e do checkout, chamadas ao ERP, timeouts, pedidos duplicados, cancelados por falta de estoque e conversão), para conseguir provar depois que as mudanças funcionaram.

**Primeiros 30 dias:** ganhos rápidos, ainda sem banco próprio. Cache no Redis entre a loja e o ERP, com TTL menor para preço e estoque e single-flight contra o stampede, mais uma CDN para os arquivos estáticos. No estoque, uma trava por produto no Redis (separado do cache). No checkout, a chamada ao ERP continua síncrona, mas com timeout, retry com backoff, idempotency key e circuit breaker. Em paralelo, começaria a conversa com o DBA do ERP para liberar o binlog.

**De 30 a 90 dias:** a loja passa a ter o próprio Postgres, com produtos e estoque separados. O Debezium lê o binlog do ERP e publica as mudanças no RabbitMQ; um consumer idempotente busca os dados pela API, grava no Postgres e invalida o cache (se o DBA não liberar, um worker consulta as mudanças periodicamente). O estoque passa a ser controlado no Postgres com reserva: quando o cliente finaliza a compra, a unidade é reservada com um update condicional e o pedido fica aguardando o pagamento, feito por um gateway. Se o pagamento for recusado ou o prazo vencer, um job libera a reserva. A trava no Redis sai. Com o pagamento confirmado, o checkout segue de forma assíncrona: o pedido e a outbox são gravados na mesma transação, um processo publica no RabbitMQ, e um worker envia ao ERP com as mesmas proteções da primeira fase, retry e DLQ. Quando o ERP fatura, a reserva vira baixa definitiva. Um job de reconciliação compara produtos, estoque e status dos pedidos da loja com o ERP e corrige as diferenças.

**Depois dos 90 dias:** migração da loja para a cloud. O ERP continua no datacenter, conectado à cloud por uma rede privada. A loja roda em containers, com gerenciamento automático e um load balancer distribuindo os acessos. Banco, cache e fila passam a ser serviços gerenciados, o que tira do time o trabalho de cuidar da infraestrutura. Em picos como a Black Friday, a loja ganha mais instâncias sozinha e volta ao normal depois. Os workers também aumentam conforme a fila cresce, mas com um limite, porque o ERP não aumenta junto: a fila segura o pico e o ERP recebe os pedidos no ritmo que aguenta. A migração seria aos poucos, começando pela vitrine.

**Observabilidade:**
Logs com correlationId e orderId, para filtrar um pedido e ver tudo o que aconteceu com ele, da API até o ERP.

**Traces:** cada compra recebe um identificador que acompanha o pedido em todas as etapas: a requisição na API, a fila, o worker e a chamada ao ERP. Cada etapa registra quanto tempo levou, e assim dá para ver numa linha do tempo onde o pedido ficou mais tempo parado (por exemplo, esperando o ERP responder).

**Métricas:**

- latência p95 da vitrine e do checkout, para saber se 95% das requisições respondem dentro do limite;
- taxa de acerto do cache;
- conversão e pedidos duplicados;
- tempo até o faturamento.

**Alertas:**

- mensagens na DLQ (falharam em todas as tentativas);
- pedidos presos em PENDENTE (algo travou na fila ou no worker);
- atraso do CDC (dados desatualizados);
- divergências na reconciliação, ou o job sem rodar;
- ERP lento (p95 alto ou circuit breaker aberto).

Os alertas seriam configurados numa ferramenta de monitoramento, como o Datadog (ou Prometheus com Grafana). A aplicação, o worker, o RabbitMQ e o Debezium enviam as métricas para essa ferramenta, que verifica as regras e avisa o time: os alertas críticos acionam o plantão (PagerDuty ou Opsgenie) e os avisos vão para o Slack. Cada alerta só dispara se o problema continuar por alguns minutos (ex.: "p95 do ERP acima de 2 s nos últimos 5 minutos"), para que picos rápidos não gerem alarme falso.

---

## Pergunta 2 — Cache, invalidação e performance da vitrine

> **NOTA: As respostas desta pergunta consideram a arquitetura final, com o Postgres da loja sincronizado com o ERP por eventos. Na fase inicial (só cache, sem banco próprio), o cache miss ainda vai ao ERP, e o TTL é o único mecanismo de atualização.**

Sobre a vitrine de produtos, preços e disponibilidade:

#### ● Onde colocaria cache? Explique o papel de cada camada.

Colocaria cache em camadas, do cliente até a fonte dos dados, cada uma evitando que a requisição vá até a próxima.

**Navegador:** guarda CSS, JavaScript e imagens, que quase não mudam. Preço e estoque não ficariam aqui, porque não temos como atualizar o navegador do cliente quando eles mudam.

**CDN:** entrega arquivos estáticos e imagens de servidores perto do cliente, sem chegar ao nosso datacenter. Numa loja com muitas fotos, isso tira bastante tráfego.

**Redis:** é o cache principal dos produtos, preços e disponibilidade, compartilhado entre as instâncias da loja. Atende a maior parte dos acessos à vitrine.

**Postgres da loja:** não é bem um cache, mas é a cópia local dos dados do ERP. Quando o dado não está no Redis, a loja busca aqui, e não no ERP. Assim o cache miss deixa de ser lento, e o ERP sai do caminho do cliente.

O cache serve só para exibir os dados. A decisão de compra (se tem estoque e qual preço cobrar) sempre passa pelo Postgres no checkout, nunca pelo cache.

#### ● Descreva TTL, invalidação, cache-aside/refresh-ahead, fallback, prevenção de cache stampede.

**TTL:** como a atualização vem pelos eventos, o TTL é só uma rede de segurança caso algum evento se perca. Seria de horas para o catálogo, minutos para o preço e menos de um minuto para a disponibilidade, sempre com uma pequena variação aleatória (jitter) para as chaves não vencerem todas juntas.

**Invalidação:** quando o produto muda no ERP, o consumer do CDC atualiza o Postgres e apaga a chave no Redis. No estoque, a chave também é apagada a cada baixa no checkout.

**Cache-aside / refresh-ahead:** a loja busca no Redis e, se não achar, busca no Postgres e grava no cache. Para os produtos mais acessados, o dado é renovado em segundo plano antes de vencer.

**Fallback:** se o Redis cair, a loja lê do Postgres; se o Postgres falhar, mostra o último valor do cache ou o produto sem a disponibilidade. A compra nunca usa o cache: o checkout sempre confere no Postgres.

**Stampede:** single-flight (só uma requisição busca o dado e as outras esperam), jitter no TTL e refresh-ahead nos produtos mais acessados. E, como o miss vai ao Postgres e não ao ERP, um pico não chega ao ERP.

#### ● Descreva métricas para validar ganho sem gerar dados obsoletos:

**○ Se o cache realmente melhorou performance/custo.**

- Latência p95 da vitrine, antes e depois: mostra se a vitrine ficou mais rápida.
- Taxa de acerto do cache: quantos acessos o Redis resolve sozinho.
- Chamadas por segundo ao ERP: devem cair bastante.
- Carga no Postgres: para o miss não virar um novo gargalo.
- Uso de memória do Redis: o custo do próprio cache.

**○ Se essa melhora não veio às custas de entregar informação velha ou incorreta.**

- Atraso do CDC: quanto tempo uma mudança no ERP leva para chegar à loja.
- Idade do dado servido: há quanto tempo o dado entregue pelo cache foi atualizado.
- Divergência no checkout: quantas vezes o preço ou a disponibilidade no checkout são diferentes do que a vitrine mostrou.
- Divergências da reconciliação: quantos dados da loja estavam diferentes do ERP.
- Fallback com valor vencido: quantas vezes a loja precisou mostrar um dado antigo porque algo falhou.

---

## Pergunta 3 — Observabilidade, Datadog ou equivalente

A liderança quer detectar degradação e furos de estoque antes de reclamações de clientes.

Sem depender de conta real em ferramenta:

#### ● Que logs estruturados você instrumentaria? Quais campos seriam obrigatórios?

Todos os logs seriam em JSON, com estes campos obrigatórios: `timestamp`, `level`, `service`, `event` (nome do evento) e `correlationId`. O correlationId é gerado quando a requisição chega e vai junto por todas as etapas (API, fila, worker, ERP), para dar para juntar todos os logs de uma mesma operação. Quando existirem, entram também o `orderId` e o `productId` (ou o id da variação, se houver cor e modelo).

Os logs principais, pensando em achar furos de estoque antes do cliente reclamar:

1. **Decisão de estoque no checkout:** userId, productId, quantidade pedida, estoque disponível no momento e resultado (baixa feita ou recusada, com o motivo).
2. **ERP recusou o pedido:** orderId, motivo retornado pelo ERP, número da tentativa, tempo entre o pedido e o envio ao ERP e se a unidade foi devolvida ao estoque.
3. **Correção da reconciliação:** productId, campo corrigido, valor antigo, valor novo e o id da execução do job.
4. **Divergência no checkout:** productId, tipo (preço ou estoque), valor mostrado na vitrine e valor real no momento da compra.
5. **Pedido cancelado:** orderId, motivo (falta de estoque, pagamento recusado, pagamento não feito no prazo, falha no faturamento, duplicidade, desistência) e quem cancelou (cliente, loja, gateway ou ERP).
6. **Ruptura (acesso a produto esgotado):** productId e há quanto tempo ele está esgotado.
7. **Pedido faturado** (orderId, tempo até o faturamento e número de tentativas)
8. **Pagamento:** orderId, resultado (confirmado ou recusado), meio de pagamento (cartão, Pix, boleto) e motivo da recusa, quando houver.

Nenhum log teria dados pessoais (nome, e-mail, CPF), só o userId.

#### ● Que métricas criaria usando counters, gauges e histograms para cache, checkout, fila e ERP?

| Área | Counter | Gauge | Histogram |
|---|---|---|---|
| **Cache** | hits e misses<br>Fallbacks acionados, por motivo (Redis fora, Postgres fora ou sem dados) | Memória usada no Redis<br>Idade do dado servido | Tempo de resposta do GET /products<br>Tempo de leitura no cache<br>Tempo de busca no Postgres no miss |
| **Checkout** | Checkouts iniciados<br>Pedidos por resultado (criado, recusado por falta de estoque, erro)<br>Duplicidades evitadas (por idempotency key)<br>Divergências entre vitrine e checkout<br>Cancelamentos por motivo<br>Acessos a produto esgotado<br>Pagamentos por resultado (confirmado, recusado, expirado) | Pedidos por status (aguardando pagamento, pago, faturado)<br>Idade do pedido pago mais antigo ainda não faturado<br>Reservas vencidas sem liberar | Tempo de resposta do checkout<br>Tempo entre o pagamento e o faturamento |
| **Fila** | Mensagens publicadas, processadas e reenviadas<br>Mensagens enviadas para a DLQ<br>Divergências por execução da reconciliação | Mensagens na fila, na DLQ e na outbox<br>Atraso do CDC | Tempo de espera na fila (até o worker)<br>Tempo de processamento no worker |
| **ERP** | Chamadas por resultado (ok, erro, timeout, recusa)<br>Retries | Estado do circuit breaker (Closed / Open / Half-Open) | Tempo de cada chamada |

**NOTAS:**

- As métricas são separadas só por categorias com poucos valores (resultado, motivo, tipo), para manter os gráficos limpos e fáceis de ler. Ids como orderId e userId ficam nos logs, onde servem para investigar cada caso.
- Os histogramas guardam a distribuição dos tempos, e não só a média. Com eles, dá para ver o p95 e o p99, ou seja, o tempo dos 5% e do 1% de requisições mais lentas. A média pode parecer boa mesmo quando parte dos clientes está esperando muito, e são esses casos lentos que mostram primeiro que algo está degradando.
- O correlationId citado nos logs é o próprio trace-id.

#### ● Que traces distribuídos seriam essenciais nos fluxos GET /products e POST /checkout assíncrono?

Cada requisição recebe um trace-id ao chegar na API, e cada etapa vira um span com a sua duração, o que permite ver onde o tempo foi gasto. A instrumentação poderia ser feita, por exemplo, com OpenTelemetry, enviando os dados para a ferramenta de monitoramento escolhida.

Quando o **GET /products** chega, a API cria um trace para aquela requisição. Dentro dele, cada etapa vira um span: a consulta ao Redis e, se o produto não estiver no cache, a busca no Postgres. No fim, dá para ver quanto tempo cada etapa levou.

Quando o **POST /checkout** chega, a API cria um trace para a compra. Dentro dele, cada etapa vira um span: a verificação da idempotência, a reserva do estoque e a gravação do pedido, até a resposta 202. A confirmação do pagamento chega depois, por um webhook do gateway, em outro trace, ligado ao pedido pelo orderId. É nele que o pedido passa para PAGO, a outbox é gravada e o worker registra a publicação, a espera na fila e cada tentativa de envio ao ERP.

Para o trace não se perder na parte assíncrona, o `traceparent` (que leva o trace-id e o span atual) é gravado numa coluna da outbox e enviado nos cabeçalhos da mensagem. O worker lê esse valor e continua o mesmo trace, criando os seus próprios spans. O trace-id também fica salvo no pedido, para encontrar o trace a partir do orderId.

#### ● Que SLI/SLO, alertas, dashboard e runbook configuraria no Datadog ou equivalente?

**SLI/SLO**

| Jornada | SLI | SLO | Justificativa |
|---|---|---|---|
| Vitrine | GET /products em menos de 300 ms e sem erro | 99% em 30 dias | 300 ms: referência comum para APIs de leitura (Google Cloud); 99%: leitura, menos crítica que o checkout, com fallback; 30 dias: janela padrão (Google SRE) |
| Checkout\* | POST /checkout respondido (202) em menos de 500 ms e sem erro | 99,5% em 30 dias | 500 ms: mais etapas que a vitrine, mas sem esperar o ERP; 99,5%: escrita, mais crítica para a receita (Google Cloud) |
| Faturamento | Pedido faturado no ERP em menos de 5 minutos após a confirmação do pagamento | 95% em 30 dias | 5 min: assíncrono, inclui fila e retries; 95%: depende do ERP, fora do controle do time; atrasos não perdem o pedido |
| Estoque\*\* | Pedido aceito que não foi cancelado por falta de estoque | 99,9% em 30 dias (no máximo 1 furo a cada 1.000 pedidos) | 99,9%: cada furo é caro (estorno, reclamação, CDC); o update condicional no Postgres elimina o overselling interno, restando só as vendas por outros canais |

\* Inviável com o checkout síncrono; vale após o assíncrono.
\*\* Vale após o controle de estoque no Postgres; com a trava no Redis, a meta inicial seria menor.

Como ainda não temos dados, essas são metas iniciais, a serem ajustadas depois das primeiras semanas de medição.

**Alertas**

Dividiria os alertas em dois grupos: os baseados nos SLOs, que avisam quando o cliente já está sendo afetado, e os de causa, que avisam de problemas no sistema antes de chegarem ao cliente. Os críticos acionam o plantão (PagerDuty ou Opsgenie, com notificação no celular) e o canal de incidentes no Slack.

**Alertas baseados nos SLOs:**
Para cada SLO, o alerta acompanha quanto do error budget já foi gasto e em quanto tempo. Se foi muita coisa em pouco tempo, tem algo errado. Se o gasto é pequeno, mas não para, a meta vai estourar no fim do mês do mesmo jeito. Me baseei na Tabela 5-6 do Google SRE Workbook (Recommended time windows and burn rates for percentages of SLO budget consumed): <https://sre.google/workbook/alerting-on-slos/>

| Alerta (vitrine, checkout, faturamento ou estoque) | Condição | Severidade |
|---|---|---|
| Consumo muito rápido | 2% do orçamento do mês em 1 hora | Crítico: aciona o plantão |
| Consumo rápido | 5% do orçamento do mês em 6 horas | Crítico: aciona o plantão |
| Consumo lento | 10% do orçamento do mês em 3 dias | Aviso: abre um chamado |

**Alertas de causa**
Avisam quando alguma parte do sistema começa a dar problema, e já apontam onde olhar. Cada um usa uma métrica que já existe e dispara quando passa de um limite por alguns minutos.

Esses alertas não esperam o cliente ser afetado: eles avisam quando alguma parte do sistema começa a dar problema, e já apontam onde olhar. Cada um usa uma métrica que já existe e dispara quando passa de um limite por alguns minutos.

| Alerta | O que olha | Dispara quando | Severidade |
|---|---|---|---|
| Divergência vitrine × checkout | % de tentativas de compra em que a vitrine mostrou disponível e a reserva foi recusada. | acima de 1% em 15 minutos | crítico. |
| Pedidos pagos parados sem faturar | idade do pedido pago mais antigo ainda não faturado. | acima de 15 minutos. | crítico. |
| Reservas vencidas sem liberar | reservas com prazo vencido que ainda não foram liberadas | acima de zero por 10 minutos | crítico. |
| Confirmações de pagamento paradas | confirmações de pagamento recebidas, comparado com o normal. | nenhuma em 15 minutos, havendo pedidos aguardando pagamento | crítico. |
| Atraso do CDC | quanto o Debezium está atrás do binlog do ERP | acima de 60 segundos por 5 minutos | crítico. |
| Mensagens na DLQ | mensagens na DLQ | qualquer mensagem por 5 minutos | Aviso |
| Reconciliação | as divergências encontradas em cada execução e o horário da última execução. | acima do normal, ou se o job não rodou. | aviso. |
| ERP lento | p95 das chamadas ao ERP e estado do circuit breaker | p95 acima de 2 segundos por 5 minutos, ou circuit breaker aberto | Aviso |

**Dashboard**

Teria um painel só, com o mais importante em cima e os detalhes embaixo:

- **SLOs**: as quatro metas (vitrine, checkout, faturamento e estoque) e quanto ainda sobra do error budget.
- **Negócio**: conversão do checkout, pedidos criados, recusados e com erro, cancelamentos por motivo e acessos a produtos esgotados.
- **Vitrine**: latência p95, taxa de acerto do cache e quantas vezes o fallback foi usado.
- **Checkout: latência p95**: divergências entre vitrine e checkout, duplicidades evitadas, pedidos por status (aguardando pagamento, pago, faturado), pedidos pagos aguardando faturamento, reservas vencidas sem liberar e confirmações de pagamento.
- **Fila** e sincronização: tamanho da fila, da DLQ e da outbox, atraso do CDC e diferenças encontradas pela reconciliação.
- **ERP**: latência p95, erros e timeouts, retries e se o circuit breaker está aberto.

**Runbook**

Cada alerta crítico teria um runbook, com o link dentro do próprio alerta (no Datadog, na mensagem do monitor). Quem estiver de plantão abre o alerta, segue o roteiro e consegue agir sem depender de quem escreveu o código. Os runbooks ficariam junto do código (em Markdown, no repositório) ou numa wiki, e seriam revisados sempre que um incidente mostrasse algum passo faltando.

Todos seguiriam o mesmo modelo:

```text
Alerta: <nome do alerta>
O que significa: o que está acontecendo e o impacto no cliente
Como confirmar: onde olhar (dashboard, logs filtrados por orderId/trace-id, traces)
Causas prováveis e o que fazer:
  - <causa 1> → <ação>
  - <causa 2> → <ação>
Ferramentas: comandos/endpoints usados (ex.: listar pedidos pagos sem faturar, reprocessar DLQ)
Quando escalar: em que situação e para quem
```

Exemplo: no alerta de pedidos pagos parados sem faturar, o último log do pedido (`pagamento_confirmado`, `outbox_publicado`, `erp_falhou` ou `enviado_dlq`) já mostra em que etapa ele parou e qual ação seguir.

---

## Pergunta 4 — Concorrência, estoque e idempotência

Sobre o furo de estoque no checkout:

#### ● Explique por que uma checagem simples de estoque é insuficiente. Compare atomic update condicional, pessimistic lock, reserva de estoque e distributed lock.

Só checar não resolve porque a checagem e a baixa são dois passos separados. Se duas pessoas tentam comprar a última unidade ao mesmo tempo, as duas veem que tem 1 em estoque e as duas compram. Quando o segundo pedido é confirmado, já não tinha mais nada. É a famosa condição de corrida (check-then-act). Para resolver, a checagem e a baixa precisam acontecer juntas, ou ninguém pode entrar no meio delas.

**Comparativo de estratégias para evitar o overselling**

| Estratégia | Como funciona: | Prós e contras |
|---|---|---|
| **Atomic update condicional** | confere e dá baixa de uma vez só, numa única instrução no banco | é simples e instantâneo, mas só funciona quando basta descontar o estoque; não serve se a compra depender de outros passos, como esperar o pagamento |
| **Pessimistic lock** | trava a linha do produto até a transação terminar | aguenta uma lógica mais complexa, mas as compras ficam esperando na fila e pode dar deadlock |
| **Reserva de estoque** | separa a unidade por um tempo e depois confirma ou devolve | segura o produto enquanto o cliente paga, mas precisa de prazo e de um job para liberar as reservas vencidas |
| **Distributed lock** | trava o produto no Redis, fora do banco | serve quando não tem como fazer isso no banco (ex.: uma API externa), mas é frágil se a trava expirar ou o Redis cair |

#### ● Como usaria idempotência para tolerar retry, duplo clique e reprocessamento? Como testaria que a solução evita overselling?

Cada compra teria uma idempotency key, enviada no cabeçalho do checkout. Chave nova, o back-end processa; chave repetida, devolve o mesmo pedido. Ela fica numa coluna única da tabela de pedidos, gravada junto com a reserva, então até dois cliques simultâneos geram um pedido só.

A chave pode ser gerada pelo front, ao abrir a tela de finalização, ou pelo back-end, que a devolve para o front usar.

No reprocessamento, o worker confere pelo orderId se o pedido já foi ao ERP, e o webhook de pagamento ignora confirmações repetidas.

Nos testes automatizados, com um Postgres de verdade: várias requisições com a mesma chave devem gerar um só pedido, e várias compras simultâneas de um produto com 1 unidade devem ter só uma aprovada, sem estoque negativo.

---

## Pergunta 5 — Mensageria, resiliência, contrato e IA

Sobre o checkout assíncrono e a entrega da solução:

#### ● Você publicaria mensagem na fila antes ou depois de gravar o pedido? Como evitaria pedido fantasma e mensagem fantasma? Inclua retry, DLQ, OpenAPI, testes e prompts de IA relevantes.

**1. Confirmação, outbox e worker (pedido fantasma e mensagem fantasma)**

- No POST /checkout, a loja reserva a unidade, grava o pedido como `AGUARDANDO_PAGAMENTO` e devolve 202. Nesse momento, nada vai para a fila.
- O pedido é confirmado quando chega o webhook do gateway. Numa única transação, o pedido passa para `PAGO` e o registro entra na outbox. Ou os dois são gravados, ou nenhum.
- Depois do commit, um worker lê a outbox (`status = PENDENTE`, com `FOR UPDATE SKIP LOCKED`) e publica no RabbitMQ. Só marca o registro como publicado depois que o broker confirma o recebimento (publisher confirm).
- Pedido fantasma (pago e nunca enviado ao ERP): não acontece, porque o registro pendente continua na outbox até ser publicado.
- Mensagem fantasma (mensagem de um pedido que não existe): não acontece, porque a mensagem só existe se a transação deu commit.
- Isso garante entrega pelo menos uma vez (at-least-once). Uma mensagem duplicada é tratada pelo worker do ERP, que confere pelo orderId antes de enviar.

**2. Retry e DLQ**

Sim, a alternativa trata os dois. Na publicação, o registro fica PENDENTE e o worker da outbox tenta de novo no ciclo seguinte. No consumo, o RabbitMQ faz retry com backoff e, quando as tentativas acabam, manda a mensagem para a DLQ, o que dispara um alerta e permite reprocessar. A reconciliação com o ERP é a última rede de segurança.

**3. Papel do OpenAPI**

É o contrato da API: documenta as rotas, os campos e as respostas, gera o Swagger UI e os clientes, e serve de base para testes de contrato.

- `POST /checkout` recebe o header `Idempotency-Key` e o body `{ items: [{ productId, quantity }] }`. Retorna 202 com `{ orderId, status }` e o header `Location`, e os erros 400 (dados inválidos), 409 (sem estoque) e 422.
- `GET /orders/{id}/status` recebe o orderId no path. Retorna 200 com `{ orderId, status (enum: AGUARDANDO_PAGAMENTO, PAGO, FATURADO, CANCELADO), updatedAt }`, ou 404.

**4. Testes de unicidade da compra**

Testes de integração com um Postgres de verdade (por exemplo, Testcontainers), disparando as requisições em paralelo com `Promise.all`:

- N requisições com a mesma Idempotency-Key geram 1 pedido só, e todas devolvem o mesmo orderId.
- N compras de um produto com 1 unidade em estoque: 1 recebe 202 e as outras 409, e o estoque termina em 0, nunca negativo.
- A mesma mensagem entregue duas vezes ao worker gera 1 chamada só ao ERP falso.

---

# Parte 1.B — Mini-tarefa Prática Backend

*Orientação: suba o código em um repositório público pessoal no GitHub e cole o link no final da sua resposta. Mantenha a solução pequena e executável.*

## Escopo da mini-tarefa

Implemente um pequeno serviço backend para a CaseCellShop que exponha catálogo de produtos com cache, inicie um checkout assíncrono e permita consultar o status do pedido.

Use dados em memória ou serviços locais/simulados se preferir. O objetivo é demonstrar raciocínio sênior de backend, cache, observabilidade e consistência, não construir um e-commerce completo.

Não é necessário implementar autenticação, pagamento real, deploy, front-end ou integração real com ERP. Explique qualquer simplificação feita por se tratar de desafio técnico.

## O que esperamos observar na entrega

### Back-end — API, cache e contrato

- [ ] GET /products retorna produtos e usa cache com TTL ou estratégia equivalente.
- [ ] POST /checkout inicia uma compra e retorna 202 Accepted com orderId/status.
- [ ] GET /orders/{orderId}/status permite acompanhar o processamento.
- [ ] Há OpenAPI ou contrato equivalente com schemas de sucesso e erro.

### Observabilidade

- [ ] Logs estruturados incluem correlationId/requestId e orderId quando existir.
- [ ] Há métricas relevantes, incluindo cache hit/miss e processamento de checkout/fila.
- [ ] Há trace/span real ou stub justificado ligando request, cache, repo fake e worker.
- [ ] README inclui exemplo de dashboard, alerta ou runbook para Datadog ou equivalente.

### Concorrência, assíncrono e entrega

- [ ] Checkout evita venda além do estoque usando atomic update, lock, reserva ou simulação coerente.
- [ ] Há idempotência simples para retries ou duplo clique e worker simulando envio ao ERP.
- [ ] Testes automatizados cobrem regra de negócio, cache e concorrência.
- [ ] README documenta decisões, trade-offs, limitações, instruções para rodar e prompts de IA.

## Como entregar

- [ ] Respostas das 5 perguntas conceituais (Parte 1.A).
- [ ] Link do repositório GitHub público (Parte 1.B).
- [ ] README, OpenAPI ou contrato equivalente, e PROMPTS.md quando aplicável.

**Link do repositório:** _<cole aqui o link do repositório GitHub>_
