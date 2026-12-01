# backend

This project contains source code and supporting files for a serverless application that you can deploy with the SAM CLI. It includes the following files and folders.

- service-os-api - Code for the API Lambda function written in TypeScript.
- hello-world - Existing Lambda retained temporarily for the `/hello` endpoint.
- events - Invocation events that you can use to invoke the function.
- service-os-api/tests and hello-world/tests - Unit tests for the Lambda functions.
- template.yaml - A template that defines the application's AWS resources.

The application uses several AWS resources, including Lambda functions and an API Gateway API. These resources are defined in the `template.yaml` file in this project. You can update the template to add AWS resources through the same deployment process that updates your application code.

## Verificações locais

Com Node.js 24 e SAM CLI, instale as dependências e execute as verificações a
partir deste diretório:

```bash
cd service-os-api
npm ci
npm run typecheck
npm run lint
npm test
cd ..
cd hello-world
npm ci
npm run typecheck
npm run lint
npm test
cd ..
sam build
```

Para testar cadastros, OSs e concorrência, com o DynamoDB Local disponível em
`http://127.0.0.1:8000`, execute em `backend/service-os-api`:

```bash
npm run test:integration
```

Os testes criam tabelas temporárias com nomes aleatórios e tentam removê-las
ao terminar; uma interrupção abrupta pode exigir limpeza manual dessas tabelas.

O lint verifica os arquivos TypeScript sem modificá-los. `sam build` prepara
os artefatos localmente; não realiza deploy. Toda execução de deploy para AWS
deve ser feita por uma pessoa humana, conforme [CONSTITUTION.md](../CONSTITUTION.md).

## SAM e DynamoDB Local

Com o Docker e o DynamoDB Local já disponíveis na porta 8000, prepare a
configuração local uma vez, a partir de `backend/`:

```bash
test -e env.local.json || cp env.local.example.json env.local.json
sam build
```

O arquivo `env.local.json` não é versionado. O exemplo configura `APP_ENV`
como `local` e `DYNAMODB_ENDPOINT` como `http://host.docker.internal:8000`,
endereço pelo qual o contêiner Lambda acessa a porta publicada no host. Ajuste
o endpoint se o Docker estiver em outro host. Se o arquivo já existia antes
desta configuração, adicione nele os campos que constam no exemplo, sem
sobrescrever valores existentes.

Preencha `RESEND_API_KEY` e `LOCAL_ADMIN_API_KEY` no arquivo local usando um
editor; os valores vazios do exemplo são inválidos. Configure também
`DYNAMODB_TABLE_NAME`, `RESEND_FROM_EMAIL` e `CORS_ALLOWED_ORIGIN`. A tabela
de exemplo ainda não é criada automaticamente. Não compartilhe o arquivo nem
registre suas chaves no Git, em logs ou em argumentos de comandos. A API
valida a configuração em cada invocação e informa a variável ausente ou
inválida sem exibir seu valor. No ambiente local, a Lambda valida o cabeçalho
`x-api-key` nas operações protegidas, pois o SAM CLI não reproduz necessariamente
a validação do API Gateway. Uma chave ausente ou inválida retorna 403
`INVALID_API_KEY`.

Em produção, o template SAM recebe `DynamoDBTableName`, `ResendApiKey`,
`ResendFromEmail` e `CorsAllowedOrigin`; `ResendApiKey` usa `NoEcho`.
O runtime Lambda fornece `AWS_REGION`; `DYNAMODB_ENDPOINT` deve permanecer
vazio em produção. `NoEcho` não impede que a variável de ambiente da Lambda
seja acessada por identidades com permissões adequadas. A pessoa responsável
deve fornecer a chave por um mecanismo seguro e restringir seu acesso, sem
salvá-la no `samconfig.toml` ou passá-la em argumentos de comandos.

O template cria uma API key gerada pelo API Gateway e a associa ao estágio
`Prod` por um usage plan. Após o deploy humano, uma pessoa autorizada deve
obtê-la pelo console AWS e distribuí-la de forma segura, sem incluí-la no
frontend. A chave é compartilhada e não identifica usuários.

Por padrão, as operações da API exigem a chave em produção. Para cada nova
operação pública prevista no [contrato](../openapi.yaml), configure
`Auth.ApiKeyRequired: false` no evento SAM e inclua método e caminho em
`publicRoutes` na validação local. Mantenha as operações administrativas
protegidas nos dois ambientes. Os endpoints de cadastro, OS e revisão de
notificações seguem o [contrato](../openapi.yaml).
O endpoint público `GET /technicians/{code}/summary` retorna apenas código e
nome; a consulta completa `GET /technicians/{code}` continua administrativa.
`GET /technicians` lista código e nome dos técnicos, inclusive cadastros
existentes, com paginação pelo índice `GSIProfiles`. A consulta é eventualmente
consistente e não oferece retrato imutável.

O CORS aceita somente a origem configurada em `CORS_ALLOWED_ORIGIN` e permite
preflight sem chave. No perfil local, o parâmetro SAM `CorsAllowedOrigin`
configura a origem do preflight; mantenha-o coerente com a variável no
`env.local.json` se alterar a porta do frontend. Em produção, informe a origem
HTTPS exata em `CorsAllowedOrigin`, usada tanto pelo API Gateway quanto pela
Lambda. CORS não substitui autenticação ou autorização.

Inicie a API com o perfil local:

```bash
./start.local.sh
```

O script usa credenciais fictícias e a região `us-east-1`, sem alterar as
variáveis do terminal. Execute `sam build` novamente após alterações no backend.

Em outro terminal, verifique a API de exemplo:

```bash
curl http://localhost:3001/hello
```

O template define uma única tabela DynamoDB, com os índices descritos no
[plano](../PLAN.md). Em produção, o nome é fornecido no parâmetro
`DynamoDBTableName`; a tabela usa cobrança sob demanda e é retida ao remover
a stack ou substituí-la. Trocar o nome cria outra tabela, sem migrar os dados.
Somente uma pessoa humana pode executar o deploy.

O API Gateway invoca as Lambdas por integração proxy, sem acesso direto ao
DynamoDB. A função `service-os-api` atende os cadastros e as operações de OS
implementadas; a função antiga
`HelloWorldFunction` permanece para `/hello` até uma etapa posterior. O nome
físico `service-os-api` deve estar disponível na conta e região antes do deploy.
As funções recebem permissões para consultar e modificar itens somente
na tabela da stack, inclusive em transações, e consultar seus índices.
O frontend usa apenas a URL pública da API e não recebe credenciais AWS.

O `sam build` e a execução local não criam nem modificam tabelas. A tabela
local ainda precisa ser criada separadamente com o mesmo schema do template.
Uma tabela local existente precisa receber o índice `GSIProfiles` antes de usar
a listagem de técnicos. Na AWS, a criação do índice deve ser feita por deploy
humano: aguarde o backfill terminar e o índice ficar `ACTIVE` antes de usar
a listagem. O índice contém todas as linhas da tabela, pois todas possuem
`PK` e `SK`, e adiciona custos de armazenamento e escrita.
Os cadastros usam o endpoint configurado para operações locais, sem alternar
silenciosamente para o DynamoDB da AWS. As consultas individuais são
consistentes; as listagens de clientes e técnicos usam índices com consistência
eventual. Elas retornam apenas código e nome e aceitam `limit` e `cursor`
conforme o contrato. A criação e a consulta individual completa exigem API
key administrativa; as listagens são públicas.

A API cria o rascunho e sua reserva na mesma transação e permite atualização
parcial apenas de rascunhos. A consulta por ID ou combinação usa leitura
consistente; a listagem mensal paginada usa índices de consistência eventual e
inclui OSs canceladas. O salvamento da hora de fechamento não fecha a OS nem
envia e-mail.

## Fechamento, cancelamento e revisão

`POST /service-orders/{id}/close` recebe `{"closingTime":"17:00"}` e valida a
OS antes de enviar o e-mail. `POST /service-orders/{id}/cancel` recebe
`{"reason":"motivo"}`. Ambos enviam pelo Resend ao cliente com cópia para o
técnico. O fechamento envia conteúdo formatado em HTML e uma versão em texto
para leitores que não exibem HTML. O cancelamento libera a reserva apenas após
o aceite e a atualização transacional. **A execução local também envia e-mails reais**: confirme os
destinatários antes de testar. Os testes automatizados simulam o Resend.

Se o envio falhar, a OS mantém o status; no fechamento, a hora informada
permanece salva. Um resultado desconhecido permite nova tentativa, mas pode
causar e-mail duplicado. Uma tentativa interrompida permanece bloqueada até
60 segundos após seu início; na próxima leitura consistente da OS por ID ou
combinação, passa a `result_unknown`. A Lambda tem timeout de 30 segundos,
que deve permanecer inferior ao prazo de recuperação.

Quando o aceite é identificado mas a atualização do status falha, a API tenta
registrar uma revisão e bloquear a OS. Uma pessoa autorizada deve consultar
`GET /admin/notification-reviews`, verificar o envio no Resend e usar
`POST /admin/notification-reviews/{reviewId}/resolve` com `resendVerified: true`,
justificativa e ação `complete` ou `allow_retry`, conforme o
[contrato](../openapi.yaml). Essas operações exigem a API key administrativa;
ela não identifica a pessoa nem comprova a verificação. Se também não for
possível registrar a revisão, o estado poderá ser recuperado como resultado
desconhecido e uma repetição poderá duplicar o envio.

If you prefer to use an integrated development environment (IDE) to build and test your application, you can use the AWS Toolkit.  
The AWS Toolkit is an open source plug-in for popular IDEs that uses the SAM CLI to build and deploy serverless applications on AWS. The AWS Toolkit also adds a simplified step-through debugging experience for Lambda function code. See the following links to get started.

* [CLion](https://docs.aws.amazon.com/toolkit-for-jetbrains/latest/userguide/welcome.html)
* [GoLand](https://docs.aws.amazon.com/toolkit-for-jetbrains/latest/userguide/welcome.html)
* [IntelliJ](https://docs.aws.amazon.com/toolkit-for-jetbrains/latest/userguide/welcome.html)
* [WebStorm](https://docs.aws.amazon.com/toolkit-for-jetbrains/latest/userguide/welcome.html)
* [Rider](https://docs.aws.amazon.com/toolkit-for-jetbrains/latest/userguide/welcome.html)
* [PhpStorm](https://docs.aws.amazon.com/toolkit-for-jetbrains/latest/userguide/welcome.html)
* [PyCharm](https://docs.aws.amazon.com/toolkit-for-jetbrains/latest/userguide/welcome.html)
* [RubyMine](https://docs.aws.amazon.com/toolkit-for-jetbrains/latest/userguide/welcome.html)
* [DataGrip](https://docs.aws.amazon.com/toolkit-for-jetbrains/latest/userguide/welcome.html)
* [VS Code](https://docs.aws.amazon.com/toolkit-for-vscode/latest/userguide/welcome.html)
* [Visual Studio](https://docs.aws.amazon.com/toolkit-for-visual-studio/latest/user-guide/welcome.html)

## Deploy the sample application

The Serverless Application Model Command Line Interface (SAM CLI) is an extension of the AWS CLI that adds functionality for building and testing Lambda applications. It uses Docker to run your functions in an Amazon Linux environment that matches Lambda. It can also emulate your application's build environment and API.

To use the SAM CLI, you need the following tools.

* SAM CLI - [Install the SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/serverless-sam-cli-install.html)
* Node.js - [Install Node.js 24](https://nodejs.org/en/), including the NPM package management tool.
* Docker - [Install Docker community edition](https://hub.docker.com/search/?type=edition&offering=community)

To build and deploy your application for the first time, run the following in your shell:

```bash
sam build
sam deploy --guided
```

The first command will build the source of your application. The second command will package and deploy your application to AWS, with a series of prompts:

* **Stack Name**: The name of the stack to deploy to CloudFormation. This should be unique to your account and region, and a good starting point would be something matching your project name.
* **AWS Region**: The AWS region you want to deploy your app to.
* **Confirm changes before deploy**: If set to yes, any change sets will be shown to you before execution for manual review. If set to no, the AWS SAM CLI will automatically deploy application changes.
* **Allow SAM CLI IAM role creation**: Many AWS SAM templates, including this example, create AWS IAM roles required for the AWS Lambda function(s) included to access AWS services. By default, these are scoped down to minimum required permissions. To deploy an AWS CloudFormation stack which creates or modifies IAM roles, the `CAPABILITY_IAM` value for `capabilities` must be provided. If permission isn't provided through this prompt, to deploy this example you must explicitly pass `--capabilities CAPABILITY_IAM` to the `sam deploy` command.
* **Save arguments to samconfig.toml**: If set to yes, your choices will be saved to a configuration file inside the project, so that in the future you can just re-run `sam deploy` without parameters to deploy changes to your application.

You can find your API Gateway Endpoint URL in the output values displayed after deployment.

## Use the SAM CLI to build and test locally

Build your application with the `sam build` command.

```bash
backend$ sam build
```

The SAM CLI installs each function's dependencies, compiles TypeScript with esbuild, creates deployment packages, and saves them in the `.aws-sam/build` folder.

Test a single function by invoking it directly with a test event. An event is a JSON document that represents the input that the function receives from the event source. Test events are included in the `events` folder in this project.

Run functions locally with the local profile:

```bash
AWS_ACCESS_KEY_ID=local AWS_SECRET_ACCESS_KEY=local AWS_DEFAULT_REGION=us-east-1 \
  sam local invoke HelloWorldFunction --config-env local --event events/event.json
```

The local API profile and its port are documented in **SAM e DynamoDB Local** above.

The SAM CLI reads the application template to determine the API's routes and the functions that they invoke. The `Events` property on each function's definition includes the route and method for each path.

```yaml
      Events:
        HelloWorld:
          Type: Api
          Properties:
            Path: /hello
            Method: get
```

## Add a resource to your application
The application template uses AWS Serverless Application Model (AWS SAM) to define application resources. AWS SAM is an extension of AWS CloudFormation with a simpler syntax for configuring common serverless application resources such as functions, triggers, and APIs. For resources not included in [the SAM specification](https://github.com/awslabs/serverless-application-model/blob/master/versions/2016-10-31.md), you can use standard [AWS CloudFormation](https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/aws-template-resource-type-ref.html) resource types.

## Fetch, tail, and filter Lambda function logs

To simplify troubleshooting, SAM CLI has a command called `sam logs`. `sam logs` lets you fetch logs generated by your deployed Lambda function from the command line. In addition to printing the logs on the terminal, this command has several nifty features to help you quickly find the bug.

`NOTE`: This command works for all AWS Lambda functions; not just the ones you deploy using SAM.

```bash
backend$ sam logs -n HelloWorldFunction --stack-name backend --tail
```

You can find more information and examples about filtering Lambda function logs in the [SAM CLI Documentation](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/serverless-sam-cli-logging.html).

## Unit tests

Tests are defined in the `service-os-api/tests` and `hello-world/tests` folders. Use NPM to install the [Jest test framework](https://jestjs.io/) and run unit tests.

```bash
backend$ cd service-os-api
service-os-api$ npm ci
service-os-api$ npm test
```

## Cleanup

To delete the sample application that you created, use the AWS CLI. Assuming you used your project name for the stack name, you can run the following:

```bash
sam delete --stack-name backend
```

## Resources

See the [AWS SAM developer guide](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/what-is-sam.html) for an introduction to SAM specification, the SAM CLI, and serverless application concepts.

Next, you can use AWS Serverless Application Repository to deploy ready to use Apps that go beyond hello world samples and learn how authors developed their applications: [AWS Serverless Application Repository main page](https://aws.amazon.com/serverless/serverlessrepo/)
