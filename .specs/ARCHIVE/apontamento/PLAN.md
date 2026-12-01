# Plano de implementação — Apontamento de OS

Este plano transforma a `SPEC.md` em uma implementação incremental em um repositório inicialmente vazio. As escolhas marcadas como “dúvida” serão confirmadas antes da implementação dos componentes correspondentes.

## 1. Objetivo e escopo da primeira versão

Criar:

- uma aplicação web Next.js, otimizada para uso em celular;
- uma API REST em AWS SAM;
- persistência em DynamoDB;
- cadastro de técnicos e clientes por API;
- envio de e-mails de fechamento e cancelamento pelo Resend;
- consulta de OSs por mês/ano, técnico e cliente.

Fora do escopo desta versão:

- autenticação;
- histórico de alterações;
- frontend para cadastros;
- qualquer outra informação não descrita na `SPEC.md`.

## 2. Arquitetura proposta

- **Frontend:** Next.js com React e TypeScript.
- **Backend:** AWS SAM, com funções Lambda e API Gateway expostas por uma API REST.
- **Banco:** uma única tabela DynamoDB seguindo o padrão Single Table Design para técnicos, clientes e OSs.
- **Acesso aos dados:** somente funções Lambda da API poderão acessar DynamoDB. O frontend não terá credenciais AWS e o API Gateway não terá integração direta com DynamoDB.
- **Notificações:** chave do Resend fornecida por variável de ambiente no ambiente de implantação.
- **Ambiente de implantação:** o frontend e o backend poderão ser implantados separadamente; o frontend receberá a URL da API por variável de ambiente.
- **Governança de implantação:** consultar [CONSTITUTION.md](/Users/msilver/SilicoOS/silico-os/CONSTITUTION.md). Todo deploy para AWS, via SAM ou Amplify, deverá ser executado por uma pessoa humana.

Decisões confirmadas:

- Next.js 15 com Node.js 24;
- região AWS `us-east-1`;
- frontend hospedado no AWS Amplify;
- API pelo URL gerado pelo API Gateway;
- endpoints administrativos protegidos por API key;
- desenvolvimento local com SAM CLI e DynamoDB Local.
- identificadores internos das OSs serão UUID;
- cadastros permitirão criação e consulta, sem atualização nesta versão;
- não haverá endpoint separado para validar o técnico;
- clientes terão código próprio de até cinco caracteres;
- consultas serão paginadas, com mês/ano obrigatório e filtros de técnico e cliente opcionais;
- haverá pipeline de CI/CD.

O remetente do Resend será `noreply@menumvip.com`.

No runtime, o fluxo obrigatório será `Frontend -> API Gateway -> Lambda -> DynamoDB`. O API Gateway não terá acesso direto ao DynamoDB.
O template associa a API à Lambda por integração proxy e concede à função acesso restrito à tabela e à consulta de seus índices; operações transacionais usam as permissões das ações individuais. As operações de negócio e seus acessos ao banco serão implementados nas próximas milestones.

### Configuração por ambiente

Haverá dois ambientes: **local** e **produção**. Não haverá ambiente AWS de desenvolvimento ou homologação nesta versão. A região de produção será `us-east-1`, usando a conta AWS escolhida pelo responsável pelo projeto.

| Configuração           | Local                                                 | Produção                                                           |
| ---------------------- | ----------------------------------------------------- | ------------------------------------------------------------------ |
| Frontend               | Next.js local, normalmente em `http://localhost:3000` | AWS Amplify, em URL definida na implantação                        |
| API                    | SAM CLI local, normalmente em `http://localhost:3001` | API Gateway, com URL gerada pela AWS                               |
| DynamoDB               | DynamoDB Local, com tabela própria e endpoint local   | Uma tabela DynamoDB Single Table Design, separada dos dados locais |
| Resend                 | Serviço real, mesma chave e remetente da produção     | Serviço real, mesma chave e remetente do ambiente local            |
| Remetente              | `noreply@menumvip.com`                                | `noreply@menumvip.com`                                             |
| Destinatários          | Sem restrição de destinatários                        | Cliente, com cópia ao técnico                                      |
| API key administrativa | Chave própria para uso local                          | Chave administrativa de produção, configurada no API Gateway       |

O ambiente local enviará e-mails reais, inclusive para destinatários que não sejam de teste. Não haverá redirecionamento automático nem lista de bloqueio; é responsabilidade de quem opera os testes conferir o cliente e o técnico antes de enviar. A mesma chave do Resend nos dois ambientes aumenta o impacto caso ela seja exposta.

#### Valores de configuração

Os nomes abaixo são o contrato de configuração a ser implementado; valores de produção, URLs e credenciais não devem ser incluídos no repositório.

| Variável                   | Usada por                                           | Local                                                                | Produção                                                                    |
| -------------------------- | --------------------------------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `NEXT_PUBLIC_API_BASE_URL` | Frontend                                            | URL da API SAM local                                                 | URL do API Gateway                                                          |
| `APP_ENV`                  | API                                                 | `local`                                                              | `production`                                                                |
| `DYNAMODB_TABLE_NAME`      | API                                                 | Nome da tabela local                                                 | Nome da tabela de produção, obtido da implantação SAM                       |
| `DYNAMODB_ENDPOINT`        | API                                                 | Endpoint do DynamoDB Local acessível pelas Lambdas locais            | Ausente; usar o endpoint AWS padrão                                         |
| `RESEND_API_KEY`           | API                                                 | Chave do Resend fornecida localmente                                 | A mesma chave, fornecida como variável de ambiente da Lambda na implantação |
| `RESEND_FROM_EMAIL`        | API                                                 | `noreply@menumvip.com`                                               | `noreply@menumvip.com`                                                      |
| `CORS_ALLOWED_ORIGIN`      | API Gateway/API                                     | Origem do frontend local                                             | Origem HTTPS exata do frontend implantado no Amplify                        |
| `LOCAL_ADMIN_API_KEY`      | Execução local da API e ferramentas administrativas | Chave local para reproduzir a proteção dos endpoints administrativos | Não utilizada                                                               |

- No SAM local, o endpoint do DynamoDB deve ser acessível de dentro do contêiner Lambda; por exemplo, `http://host.docker.internal:8000` quando o DynamoDB Local estiver no host. Usar credenciais fictícias para esse endpoint local, sem apontar para recursos AWS reais.
- O frontend valida `NEXT_PUBLIC_API_BASE_URL` na inicialização; a API valida as variáveis obrigatórias a cada invocação. A URL pública é incorporada ao build do Next.js, que deve ser refeito ao alterá-la.
- Em produção, usar a região fornecida pelo runtime AWS e as permissões da função Lambda para a tabela; não configurar credenciais AWS estáticas na aplicação. A ausência ou configuração incorreta de valores obrigatórios deve gerar erro explícito, sem alternar silenciosamente entre banco local e AWS ou entre envio real e simulado.
- O template SAM recebe os valores de produção por parâmetros. O parâmetro da chave Resend usa `NoEcho`, mas o acesso à configuração de ambiente da Lambda também deve ser restrito por permissões AWS.
- A proteção local dos endpoints administrativos deve reproduzir o contrato de API key, mesmo se a execução local do SAM não aplicar a validação do API Gateway. Em produção, a chave é validada pelo API Gateway; não é variável do frontend.
- O template cria a API key no API Gateway e a associa ao estágio por um usage plan. As operações exigem chave por padrão; cada rota pública do contrato precisa de exceção no evento SAM e na lista de rotas públicas usada pela validação local. O preflight CORS não exige chave.
- A API key administrativa e a chave do Resend são segredos: fornecer localmente por configuração ignorada pelo Git e, em produção, por um mecanismo de provisionamento restrito a pessoas autorizadas. Não registrá-las em código, arquivos versionados, logs, argumentos de comando ou variáveis públicas do frontend.
- `NEXT_PUBLIC_API_BASE_URL` é público; nenhum segredo deve usar o prefixo `NEXT_PUBLIC_`. Restringir CORS às origens configuradas. A API key é uma chave compartilhada, não identifica a pessoa que a utiliza e não substitui autenticação de usuários.
- Manter exemplos de configuração sem valores secretos e documentar como inicializar a tabela local e fornecer as variáveis. A execução de deploy para AWS, inclusive a publicação no Amplify, permanece exclusivamente humana; CI e integração com repositório não devem disparar deploy automaticamente.

## 3. Modelo de domínio

### Estados da OS

- `rascunho`: criada ou alterável;
- `fechada`: encerrada e imutável;
- `cancelada`: cancelada e imutável.

Uma OS com status `rascunho` pode ser fechada ou cancelada. A única exceção operacional é que uma OS fechada não pode ser reaberta, mas pode ser cancelada.

### Identidade

Usar uma chave estável gerada pela API para identificar cada OS internamente. A chave pública será composta por técnico, cliente e data, exceto para distinguir históricos e cancelamentos sucessivos da mesma combinação.

A combinação técnico + cliente + data identifica a OS não cancelada, seja ela rascunho ou fechada. Sua unicidade deve ser garantida por uma reserva com escrita condicional no DynamoDB.

### Registro da OS

Armazenar ao menos:

- identificador da OS;
- código do técnico;
- código do cliente;
- data no formato `YYYY-MM-DD`;
- código de referência;
- status;
- hora de abertura;
- hora de fechamento;
- intervalos com início e fim;
- texto;
- data/hora de criação;
- data/hora da última alteração;
- motivo do cancelamento, quando aplicável.

Cada intervalo será armazenado em uma estrutura própria; início ou fim podem estar ausentes no rascunho, mas ambos são obrigatórios para o fechamento. Horários serão normalizados no formato `HH:mm`.

### Técnicos

- código, máximo cinco caracteres;
- nome;
- e-mail;
- prefixo de dois caracteres.

### Clientes

- código, máximo cinco caracteres;
- nome;
- responsável;
- e-mail.

## 4. Schema de dados no DynamoDB

Usar uma única tabela DynamoDB, com chave primária composta por `PK` e `SK`.

### Entidades

- Técnico:
  - `PK = TECH#<código>`;
  - `SK = PROFILE`;
  - atributos do domínio: código, nome, e-mail e prefixo.
- Cliente:
  - `PK = CLIENT#<código>`;
  - `SK = PROFILE`;
  - atributos do domínio: código, nome, responsável e e-mail.
- OS:
  - `PK = SO#<UUID>`;
  - `SK = METADATA`;
  - atributos do domínio: identificador, técnico, cliente, data, referência, status, horários, intervalos, texto e motivo de cancelamento.
- Reserva da combinação não cancelada:
  - `PK = ACTIVE#<técnico codificado>#<cliente codificado>#<data>`;
  - `SK = SO`;
  - atributo `serviceOrderId` para referenciar a OS não cancelada.

Na chave de reserva, codificar `%` como `%25` e `#` como `%23` nos códigos
de técnico e cliente, preservando os demais caracteres. Isso impede colisões
entre combinações que contenham o separador, sem alterar os códigos exibidos.

A reserva garante que exista no máximo uma OS não cancelada para uma combinação técnico, cliente e data:

- na criação, gravar a OS e sua reserva na mesma transação, condicionada à inexistência da reserva;
- no fechamento, manter a reserva, impedindo a criação de outra OS para a combinação;
- no cancelamento, após o envio bem-sucedido do e-mail, atualizar o status e remover a reserva na mesma transação, verificando que ela pertence à OS cancelada.

Após o cancelamento, uma nova OS poderá criar outra reserva para a combinação. A transação do DynamoDB não inclui o envio ao Resend; falhas e tentativas entre essas operações devem ser tratadas explicitamente.

### Concorrência e notificações

- Criar OS e reserva em uma transação condicional. Se duas criações disputarem a mesma combinação, somente uma pode criar a reserva; a outra deve consultar a OS resultante ou receber conflito, sem criar uma segunda OS não cancelada.
- A camada de persistência distingue reserva já existente de conflito transacional concorrente; falhas não identificadas são propagadas, sem presumir que a reserva foi criada.
- Para edições concorrentes de uma OS em rascunho, prevalece o último salvamento processado. Campos omitidos não são alterados; campos enviados são substituídos, inclusive a lista inteira de intervalos. Não há rejeição por versão antiga, portanto alterações podem ser sobrescritas.
- O salvamento por combinação continua sendo uma operação de criação ou atualização. Se a OS tiver sido cancelada antes de um salvamento antigo ser processado, esse salvamento poderá criar uma nova OS para a mesma combinação.
- Serializar fechamento e cancelamento com as demais alterações da mesma OS. Enquanto uma operação de notificação estiver em andamento, recusar alterações e outras tentativas de fechar ou cancelar com conflito, sem enviar outro e-mail.
- Antes do envio, registrar de forma persistente a operação em andamento e o estado necessário para sua recuperação. Na tentativa de fechamento, salvar também a hora informada. Atualizações de estado e liberação da reserva devem usar condições e transações apropriadas.
- Identificar cada tentativa e condicionar as escritas ao identificador corrente, para impedir que uma execução antiga sobrescreva o resultado de uma tentativa posterior. Uma operação interrompida deve poder ser identificada como resultado desconhecido; não reenviar automaticamente ao recuperá-la.
- A Lambda de API tem timeout de 30 segundos. A tentativa expira após 60 segundos; na próxima leitura consistente por ID ou combinação, uma tentativa ainda em andamento e expirada é marcada como resultado desconhecido. O prazo precisa continuar maior que o timeout da Lambda, para não permitir nova tentativa enquanto a execução anterior possa estar ativa.
- Expor na consulta da OS o estado da notificação (`none`, `in_progress`, `result_unknown` ou `manual_review_required`), para orientar o usuário inclusive após perda da resposta HTTP. A consulta individual e a busca por combinação devem ler os dados necessários de forma consistente.
- Se a falha no envio for confirmada, preservar o status, encerrar a operação em andamento e permitir nova tentativa. Se o resultado do envio for desconhecido, informar o risco de duplicidade e permitir uma nova tentativa solicitada pelo usuário, sem reenvio automático.
- Quando o aceite do e-mail e a falha de atualização do status forem identificados, informar a situação e exigir intervenção manual antes de nova tentativa. Bloquear todas as alterações da OS até a resolução, mantendo a consulta disponível.
- Se o processo cair ou perder acesso ao banco antes de registrar o aceite, um envio efetivamente aceito pode ser indistinguível de um resultado desconhecido. Nessa situação, a política de permitir nova tentativa pode gerar e-mail duplicado; não é possível garantir simultaneamente bloqueio manual em todos os aceites e repetição em todos os resultados desconhecidos.
- Se a persistência da revisão também falhar após um aceite identificado, a API informa que o resultado não pôde ser confirmado; caso a operação permaneça em andamento, a recuperação pelo prazo acima a tratará como resultado desconhecido, com o mesmo risco de duplicidade.

### Procedimento de intervenção manual

1. A pessoa responsável lista e consulta as revisões pendentes por endpoints administrativos protegidos por API key, por exemplo com `curl`. O acesso ao DynamoDB continua exclusivamente pela API.
2. Ela verifica a tentativa no Resend, usando os dados da revisão e o identificador da mensagem quando disponível, e registra uma justificativa não vazia confirmando a verificação. A API registra essa declaração; a API key compartilhada não identifica quem a executou nem comprova a verificação.
3. Pela API, ela escolhe uma resolução:
   - **Concluir:** atualizar o status para fechada ou cancelada sem enviar outro e-mail; no cancelamento, liberar a reserva na mesma transação.
   - **Liberar nova tentativa:** manter o status e a reserva atuais e desbloquear a OS, sem enviar e-mail automaticamente. Uma tentativa posterior pode gerar uma notificação duplicada.
4. A resolução, o desbloqueio e a justificativa são gravados atomicamente com as condições do identificador da revisão e do estado da OS. Uma revisão já resolvida não pode alterar outra tentativa; a repetição da mesma resolução retorna o resultado registrado, e uma resolução diferente retorna conflito.
5. Manter apenas a resolução administrativa mais recente por OS, incluindo justificativa e data, além dos dados da revisão pendente. Isso não constitui histórico completo de alterações; revisões anteriores podem deixar de estar disponíveis após uma resolução posterior.

Armazenar a revisão pendente e o registro mais recente na mesma tabela DynamoDB. A consulta administrativa de pendências deve ser paginada e usar um índice apropriado. Nenhuma tela administrativa será criada nesta versão.

### Índices secundários

Definir GSI(s) reutilizáveis para consulta paginada de OSs:

- GSI1 para consultas por técnico:
  - `GSI1PK = TECH#<código>`;
  - `GSI1SK = DATE#<YYYY-MM-DD>#SO#<UUID>`;
- GSI2 para consultas por cliente:
  - `GSI2PK = CLIENT#<código>`;
  - `GSI2SK = DATE#<YYYY-MM-DD>#SO#<UUID>`;
- GSI3 para consultas pela combinação técnico e cliente:
  - `GSI3PK = TECH#<código>#CLIENT#<código>`;
  - `GSI3SK = DATE#<YYYY-MM-DD>#SO#<UUID>`;

Quando o filtro exigir técnico e cliente, a consulta deverá ser feita pelo GSI3; com apenas técnico ou apenas cliente, pelos respectivos GSI1 e GSI2; sem filtros, será usada uma chave de consulta por mês.

Para a consulta sem técnico nem cliente, incluir um GSI mensal:

- `GSIMonthPK = MONTH#<YYYY-MM>`;
- `GSIMonthSK = DATE#<YYYY-MM-DD>#SO#<UUID>`.

Reutilizar o GSI1 com partições distintas para outras listagens paginadas:

- clientes: `GSI1PK = CLIENTS` e `GSI1SK = CLIENT#<código>`, em ordem crescente de código;
- revisões manuais pendentes: `GSI1PK = REVIEW#PENDING` e `GSI1SK = REVIEW#<identificador da revisão>`. Somente revisões pendentes devem possuir essas chaves.

Os registros de técnicos não participam desses índices. Os GSIs são esparsos e suas consultas são eventualmente consistentes; leituras que exigem consistência devem usar a tabela principal. A listagem pública de clientes deve retornar apenas código e nome, apesar da projeção completa dos índices.

O nome da tabela de produção é fornecido no parâmetro `DynamoDBTableName` do SAM. A tabela usa cobrança sob demanda e é retida quando a stack é removida ou a tabela é substituída; trocar o nome cria outra tabela e não migra os dados.

## 5. API REST

Implementar endpoints separados por recurso e manter validação centralizada.

### Técnicos

- `GET /technicians/{code}`
- `POST /technicians`

### Clientes

- `GET /clients` para listar clientes disponíveis para seleção no frontend;
- `GET /clients/{code}`
- `POST /clients`

Os cadastros permitem criação e consulta, sem atualização nesta versão. As operações administrativas de cadastro são protegidas por API key; a listagem de clientes utilizada pelo frontend não deve exigir essa chave administrativa.

### OS

- `GET /service-orders?technicianCode=&clientCode=&date=`
- `PUT /service-orders` para criar uma OS quando não houver OS não cancelada na combinação ou atualizar uma OS em rascunho;
- `GET /service-orders/{id}`;
- `POST /service-orders/{id}/close`;
- `POST /service-orders/{id}/cancel`;
- `GET /service-orders?month=&year=&technicianCode=&clientCode=` para consulta paginada, com mês/ano obrigatório e técnico e cliente opcionais.

Os contratos HTTP e JSON estão definidos em [openapi.yaml](./openapi.yaml). Atualizações deverão aceitar preenchimento parcial dos campos editáveis e rejeitar qualquer alteração em uma OS fechada ou cancelada. O API Gateway também deverá retornar os erros de API key no formato previsto pelo contrato.

## 6. Regras transversais

- Validar todos os identificadores e limites de cinco caracteres.
- Validar o código do técnico contra o cadastro em toda criação e alteração de OS.
- Validar data no formato ISO local e garantir que ela pertence ao dia de São Paulo.
- Não persistir conversões de horário em UTC; armazenar `HH:mm` e a data separadamente.
- Aplicar o arredondamento no frontend e reforçar a validação no backend.
- Usar transação e escrita condicional no DynamoDB para preservar a unicidade da OS não cancelada na combinação.
- Retornar erros estruturados com mensagem amigável e código estável.
- Permitir persistir uma OS incompleta, desde que técnico, cliente e data sejam válidos.
- Impedir qualquer alteração da data após a criação.
- Impedir alterações em OS fechada ou cancelada, exceto o cancelamento de uma OS fechada.
- Tornar o fechamento e o cancelamento transacionais em relação ao status persistido: somente após sucesso do Resend atualizar o status.

## 7. Frontend

### Estrutura

- layout móvel responsivo;
- componentes de campos de hora separados por hora e minuto;
- componente reutilizável de seleção de cliente;
- componente de feedback de erros e tentativas de envio;
- armazenamento local para o último técnico e cliente.

### Navegação

Adicionar rotas próprias para:

- abertura da OS;
- apontamento de intervalos;
- texto da OS;
- fechamento;
- cancelamento;
- consulta.

A página principal não aceitará uma combinação onde o técnico esteja vazio ou inválido. Ela validará o técnico no momento do salvar e consultará o cadastro também no backend.

### Persistência local

O navegador deverá lembrar somente o último código de técnico e código de cliente. Nenhum texto, intervalo ou outra informação da OS será persistida em `localStorage`.

### Validações no frontend

- fechamento obrigatório: data, abertura, fechamento e texto;
- início e fim obrigatórios em cada intervalo no fechamento, embora intervalos incompletos possam ser salvos;
- fechamento posterior à abertura;
- intervalos dentro do período da OS;
- intervalos sem sobreposição;
- início anterior ao fim;
- motivo obrigatório no cancelamento;
- validação do limite de cinco caracteres.

As validações também serão implementadas no backend, pois o frontend não é uma barreira de segurança.

## 8. Horários e cálculos

Implementar uma rotina única e testada para:

- obter o horário atual em São Paulo;
- arredondar para os minutos `00`, `15`, `30` ou `45`;
- aplicar cinco minutos como limite do arredondamento anterior;
- converter `23:59` ou `00:00` arredondado para o dia seguinte em `23:45` do dia da OS.

O total diário será calculado pela duração entre abertura e fechamento menos a soma dos intervalos válidos.

## 9. E-mail pelo Resend

O envio deverá ocorrer somente após a validação local da operação. Utilizar templates separados para fechamento e cancelamento.

### Fechamento

O e-mail incluirá:

- código de referência;
- nome do técnico;
- data;
- abertura;
- intervalos;
- fechamento;
- total de horas;
- texto da OS.

O destinatário será o e-mail do cliente, com cópia para o e-mail do técnico.

### Cancelamento

O e-mail incluirá:

- nome do técnico;
- data;
- motivo;
- texto `OS CANCELADA`.

O destinatário será o e-mail do cliente, com cópia para o e-mail do técnico.

Se o envio falhar, a API retornará erro específico e não alterará o status da OS. Na tentativa de fechamento, a hora informada permanecerá salva.

Se o Resend aceitar o e-mail e a falha de atualização do status for identificada, a API deverá informar a situação incerta e exigir intervenção manual antes de uma nova tentativa. Quando não for possível identificar o resultado do envio, uma nova tentativa solicitada pelo usuário será permitida, com risco de duplicidade. A intervenção segue o procedimento administrativo descrito na seção de concorrência.

## 10. Sequência de implementação

1. Definir decisões técnicas pendentes.
2. Criar a estrutura inicial Next.js e AWS SAM.
3. Implementar configuração compartilhada de tipos e contratos.
4. Modelar DynamoDB e criar o template SAM.
5. Implementar os cadastros de técnicos e clientes.
6. Implementar validações de data, horário e regras da OS.
7. Implementar criação, atualização e consulta da OS.
8. Implementar fechamento com Resend e escrita condicional.
9. Implementar cancelamento com Resend e escrita condicional.
10. Implementar as telas e páginas da aplicação.
11. Integrar frontend e API.
12. Criar testes unitários, de integração e de fluxo crítico.
13. Configurar ambientes e implantação.
14. Executar validação manual em celular.

## 11. Testes

Cobrir, ao menos:

- arredondamento nos limites de 05 minutos;
- conversão de horário para `23:45`;
- mesmo dia em São Paulo;
- criação da primeira OS não cancelada;
- prevenção de segunda OS não cancelada na combinação, inclusive após fechamento;
- criação após cancelamento;
- prevenção de alteração após fechamento;
- prevenção de alteração após cancelamento;
- fechamento com intervalo inválido;
- salvamento de intervalo incompleto e rejeição de fechamento enquanto incompleto;
- fechamento com intervalo sobreposto;
- fechamento posterior à abertura;
- cálculo do total descontando intervalos;
- falha do Resend sem alteração de status e com a hora de fechamento preservada;
- falha de atualização do status após aceite do e-mail, com indicação de situação incerta e intervenção manual;
- bloqueio de alterações durante revisão, ambas as resoluções administrativas e repetição concorrente ou tardia da resolução;
- edições simultâneas, salvamento antigo após cancelamento e conflito durante envio;
- resultado de envio desconhecido, recuperação da operação e nova tentativa explícita com aviso de risco de duplicidade;
- sucesso do Resend e atualização de status;
- validação de códigos de técnico e cliente;
- consulta por mês/ano com nenhuma, uma ou ambas as opções de filtro por técnico e cliente;
- persistência apenas do técnico e cliente no navegador.

## 12. Entregáveis

- `SPEC.md` atualizado, caso novas decisões alterem requisitos;
- `PLAN.md`;
- aplicação Next.js;
- projeto AWS SAM;
- template OpenAPI;
- configuração de ambientes;
- testes automatizados;
- instruções mínimas de implantação e execução local.

## 13. Dúvidas técnicas pendentes

Nenhuma dúvida bloqueante restante. A consulta terá paginação e não terá limite máximo adicional de OSs por mês.
