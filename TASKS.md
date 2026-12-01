# Tarefas — Apontamento de OS

Referências: [SPEC.md](./SPEC.md), [PLAN.md](./PLAN.md) e [CONSTITUTION.md](./CONSTITUTION.md). As tarefas estão organizadas em milestones; cada marco deve ser validado antes de seus dependentes.

Cada item é identificado por `milestone.item` (por exemplo, `2.2`).

## Milestone 1 — Alinhamento e contratos

**Objetivo:** eliminar inconsistências do plano e estabelecer os contratos da aplicação.

- [x] **1.1** Revisar e confirmar: uma OS **fechada continua impedindo** outra OS não cancelada para a mesma combinação de técnico, cliente e data.
- [x] **1.2** Corrigir o plano para manter a reserva após o fechamento e liberá-la somente no cancelamento.
- [x] **1.3** Corrigir os endpoints de cadastro no plano para refletir a decisão de permitir apenas criação e consulta, incluindo listagem de clientes para o frontend.
- [x] **1.4** Definir os contratos OpenAPI da API: campos, operações, validações, erros e paginação em [openapi.yaml](./openapi.yaml).
- [x] **1.5** Definir a política de concorrência, incluindo último salvamento, salvamento após cancelamento e repetição de envio com resultado desconhecido.
- [x] **1.6** Definir o procedimento de intervenção manual para aceite identificado com falha de atualização do status, mantendo todo acesso ao banco via API.
- [x] **1.7** Definir configuração por ambiente, incluindo URL da API, API key administrativa e chave do Resend, sem incluir segredos no repositório.

**Conclusão:** contratos e regras estão coerentes com a especificação e as decisões registradas.

## Milestone 2 — Estrutura e ambiente local

**Depende de:** milestone 1.

- [x] **2.1** Criar a estrutura Next.js 15/React/TypeScript e o projeto AWS SAM para Node.js 24.
- [x] **2.2** Configurar build, verificação de tipos, lint e testes com comandos documentados.
- [x] **2.3** Configurar execução local com SAM CLI e DynamoDB Local.
- [x] **2.4** Implementar e documentar as variáveis de ambiente de local e produção, com falha explícita para configuração obrigatória ausente e sem versionar segredos.
- [x] **2.5** Reproduzir a validação da API key administrativa no ambiente local e configurar a proteção e as origens CORS de produção conforme o plano.
- [x] **2.6** Criar template SAM com uma única tabela DynamoDB, chaves e índices necessários aos acessos definidos.
- [x] **2.7** Configurar API Gateway e Lambdas sem integração direta do API Gateway com o DynamoDB; o frontend acessa somente a API.

**Conclusão:** frontend e API iniciam localmente, e o template e as verificações básicas são executáveis sem deploy.

## Milestone 3 — Cadastros e persistência

**Depende de:** milestones 1 e 2.

- [x] **3.1** Implementar criação e consulta de técnicos e clientes, incluindo listagem de clientes para seleção.
- [x] **3.2** Validar códigos de até cinco caracteres, prefixo de técnico com dois caracteres e campos obrigatórios dos cadastros.
- [x] **3.3** Proteger as operações administrativas de cadastro com API key, conforme o contrato.
- [x] **3.4** Implementar acesso à tabela única para técnicos, clientes, OSs e reserva da combinação não cancelada.
- [x] **3.5** Garantir, com transação/escrita condicional, no máximo uma OS não cancelada por técnico, cliente e data, inclusive em criação concorrente.
- [x] **3.6** Testar cadastros, códigos inválidos e unicidade concorrente.

**Conclusão:** cadastros e persistência funcionam localmente e as regras de unicidade são verificadas por testes.

## Milestone 4 — Regras e API de apontamento

**Depende de:** milestone 3.

- [x] **4.1** Implementar data e horário no fuso de São Paulo e arredondamento para `00`, `15`, `30` e `45`, incluindo os limites de cinco minutos e de meia-noite.
- [x] **4.2** Implementar criação e atualização parcial de OS, validando o técnico cadastrado e preservando a data imutável.
- [x] **4.3** Gerar UUID interno e código de referência pelo prefixo do técnico e dia da OS.
- [x] **4.4** Permitir múltiplos intervalos, inclusive incompletos no rascunho, e salvar hora de fechamento sem encerrar a OS ou enviar e-mail.
- [x] **4.5** Implementar consulta da OS não cancelada por técnico, cliente e data e consulta paginada por mês/ano obrigatório, com técnico e cliente opcionais, incluindo status e OSs canceladas.
- [x] **4.6** Impedir edição e reabertura de OS fechada ou cancelada. O cancelamento de OS fechada será implementado no item 5.5.
- [x] **4.7** Testar bloqueio após fechamento, validações de data/horário e paginação.

**Conclusão:** a API permite apontar e consultar OSs, preservando as regras de identidade, status e horário.

## Milestone 5 — Fechamento, cancelamento e notificações

**Depende de:** milestones 1 e 4.

- [x] **5.1** Validar campos obrigatórios, início e fim de cada intervalo, ordem dos horários, limites e sobreposição dos intervalos no fechamento.
- [x] **5.2** Calcular o total diário descontando os intervalos.
- [x] **5.3** Integrar o Resend com remetente `noreply@menumvip.com.br`, envio ao cliente e cópia ao técnico.
- [x] **5.4** Montar e-mail de fechamento com referência, técnico, data, horários, intervalos, total e texto da OS.
- [x] **5.5** Implementar cancelamento de OS aberta ou fechada, com motivo obrigatório e e-mail contendo técnico, data, motivo e `OS CANCELADA`.
- [x] **5.6** Aplicar a estratégia de concorrência e repetição definida no milestone 1; manter o status e, no fechamento, a hora informada em caso de falha de envio, permitindo nova tentativa.
- [x] **5.7** Implementar revisão manual via API administrativa: consulta paginada, bloqueio da OS, verificação declarada e justificativa, conclusão sem reenvio ou liberação de nova tentativa, preservando apenas a resolução mais recente.
- [x] **5.8** Testar sucesso, falha e repetição das operações, inclusive concorrência, resultado desconhecido e falha de persistência após envio.
- [x] **5.9** Testar ambas as resoluções manuais, repetição e conflitos, bloqueio de alterações e acesso administrativo por API key.
- [x] **5.10** Testar liberação da reserva somente após cancelamento bem-sucedido e criação de nova OS após cancelamento.

**Conclusão:** fechamento e cancelamento respeitam as validações, notificações e regras de status, com falhas informadas.

## Milestone 6 — Interface móvel

**Depende de:** milestones 4 e 5.

- [x] **6.1** Criar página principal com código do técnico digitado, lista de clientes, data inicial de São Paulo e acesso aos seis fluxos.
- [x] **6.2** Salvar somente os últimos códigos de técnico e cliente no navegador e restaurá-los na abertura.
- [x] **6.3** Criar tela de abertura com data selecionada e horário atual arredondado para nova OS.
- [x] **6.4** Criar telas de intervalos e texto, permitindo salvar e editar apontamentos de OS aberta.
- [x] **6.5** Criar tela de fechamento com ações separadas de **Salvar** e **Fechar OS**.
- [x] **6.6** Criar tela de cancelamento com data e motivo, incluindo OS fechada.
- [x] **6.7** Criar consulta paginada por mês/ano obrigatório, com filtros opcionais de técnico e cliente, mostrando OSs e status.
- [x] **6.8** Usar seletores separados de hora e minutos; apresentar validações, erros de envio e opção de nova tentativa.
- [ ] **6.9** Testar os fluxos críticos e a persistência local; validar a usabilidade em navegador de celular. Os testes automatizados e a verificação em viewport móvel com API simulada foram executados; falta validar em dispositivo real.

**Conclusão:** os seis fluxos funcionam de ponta a ponta em interface responsiva.

## Milestone 7 — Preparação de entrega e validação

**Depende de:** milestones 2 a 6.

- [ ] **7.1** Executar as verificações automatizadas e testes de integração e de ponta a ponta.
- [ ] **7.2** Documentar execução local, configuração, cadastros via `curl`, implantação e operação.
- [ ] **7.3** Configurar CI/CD para verificações e preparação de artefatos, sem iniciar deploy automaticamente; qualquer execução de deploy AWS via SAM ou Amplify deve ser feita por uma pessoa humana, conforme [CONSTITUTION.md](./CONSTITUTION.md).
- [ ] **7.4** Preparar instruções para revisão humana de ambiente, parâmetros, recursos e impacto antes de cada deploy.
- [ ] **7.5** Uma pessoa humana executa os deploys necessários e valida a integração no ambiente implantado, incluindo Resend e testes manuais no celular.

**Conclusão:** verificações passam, documentação está disponível e o ambiente implantado foi validado por uma pessoa humana.
