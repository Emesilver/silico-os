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

- Next.js 15 com Node.js 22;
- região AWS `us-east-2`;
- frontend hospedado no AWS Amplify;
- API pelo URL gerado pelo API Gateway;
- endpoints administrativos protegidos por API key;
- desenvolvimento local com SAM CLI e DynamoDB Local.
- identificadores internos das OSs serão UUID;
- cadastros permitirão criação e consulta, sem atualização nesta versão;
- não haverá endpoint separado para validar o técnico;
- clientes terão código próprio de até cinco caracteres;
- consultas serão paginadas;
- haverá pipeline de CI/CD.

O remetente do Resend será `noreply@menumvip.com.br`.

No runtime, o fluxo obrigatório será `Frontend -> API Gateway -> Lambda -> DynamoDB`. O API Gateway não terá acesso direto ao DynamoDB.

## 3. Modelo de domínio

### Estados da OS

- `rascunho`: criada ou alterável;
- `fechada`: encerrada e imutável;
- `cancelada`: cancelada e imutável.

Uma OS com status `rascunho` pode ser fechada ou cancelada. A única exceção operacional é que uma OS fechada não pode ser reaberta, mas pode ser cancelada.

### Identidade

Usar uma chave estável gerada pela API para identificar cada OS internamente. A chave pública será composta por técnico, cliente e data, exceto para distinguir históricos e cancelamentos sucessivos da mesma combinação.

A combinação técnico + cliente + data identifica o apontamento ativo. A unicidade de uma OS ativa nessa combinação deve ser garantida por chave única ou por escrita condicional no DynamoDB.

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

Cada intervalo será armazenado em uma estrutura própria com início e fim. Horários serão normalizados no formato `HH:mm`.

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
- Reserva da combinação ativa:
  - `PK = ACTIVE#<técnico>#<cliente>#<data>`;
  - `SK = SO`;
  - atributo `serviceOrderId` para referenciar a OS ativa.

A reserva ativa garante que exista no máximo uma OS não fechada e não cancelada para uma combinação técnico, cliente e data. Ao fechar ou cancelar uma OS, ela deverá ser removida com uma transação depois do fechamento ou cancelamento, mantendo o status persistido como fechada ou cancelada. Uma nova OS poderá então criar uma nova reserva para a combinação.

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

As entidades de técnico e cliente não participarão desses GSIs. Quando o filtro exigir técnico e cliente, a consulta deverá ser feita pelo GSI3; com apenas técnico ou apenas cliente, pelos respectivos GSI1 e GSI2; sem filtros, será usada uma chave de consulta por mês.

Adicionar um GSI mensal, se necessário após os testes de volume:

- `GSIMonthPK = MONTH#<YYYY-MM>`;
- `GSIMonthSK = DATE#<YYYY-MM-DD>#SO#<UUID>`.

## 5. API REST

Implementar endpoints separados por recurso e manter validação centralizada.

### Técnicos

- `GET /technicians/{code}`
- `POST /technicians`
- `PUT /technicians/{code}`

### Clientes

- `GET /clients/{code}`
- `POST /clients`
- `PUT /clients/{code}`

### OS

- `GET /service-orders?technicianCode=&clientCode=&date=`
- `PUT /service-orders` para criar ou atualizar a OS ativa da combinação;
- `GET /service-orders/{id}`;
- `POST /service-orders/{id}/close`;
- `POST /service-orders/{id}/cancel`;
- `GET /service-orders?month=&year=&technicianCode=&clientCode=`.

Os verbos e contratos JSON serão definidos em OpenAPI/JSON Schema antes da implementação. Atualizações deverão aceitar status parcial dos campos editáveis e rejeitar qualquer alteração em uma OS fechada ou cancelada.

## 6. Regras transversais

- Validar todos os identificadores e limites de cinco caracteres.
- Validar o código do técnico contra o cadastro em toda criação e alteração de OS.
- Validar data no formato ISO local e garantir que ela pertence ao dia de São Paulo.
- Não persistir conversões de horário em UTC; armazenar `HH:mm` e a data separadamente.
- Aplicar o arredondamento no frontend e reforçar a validação no backend.
- Usar escrita condicional no DynamoDB para preservar a unicidade da combinação ativa.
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

Se o Resend falhar, a API retornará erro específico e não alterará o status da OS.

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
- criação da primeira OS ativa;
- prevenção de segunda OS ativa na combinação;
- criação após cancelamento;
- prevenção de alteração após fechamento;
- prevenção de alteração após cancelamento;
- fechamento com intervalo inválido;
- fechamento com intervalo sobreposto;
- fechamento posterior à abertura;
- cálculo do total descontando intervalos;
- falha do Resend sem alteração de status;
- sucesso do Resend e atualização de status;
- validação de códigos de técnico e cliente;
- filtros de consulta por mês/ano;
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
