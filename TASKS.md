# Tarefas — Apontamento de OS

Referências: [SPEC.md](./SPEC.md), [PLAN.md](./PLAN.md) e [CONSTITUTION.md](./CONSTITUTION.md). As tarefas estão organizadas em milestones; cada marco deve ser validado antes de seus dependentes.

## Milestone 1 — Alinhamento e contratos

**Objetivo:** eliminar inconsistências do plano e estabelecer os contratos da aplicação.

- [x] Revisar e confirmar: uma OS **fechada continua impedindo** outra OS não cancelada para a mesma combinação de técnico, cliente e data.
- [x] Corrigir o plano para manter a reserva após o fechamento e liberá-la somente no cancelamento.
- [x] Corrigir os endpoints de cadastro no plano para refletir a decisão de permitir apenas criação e consulta, incluindo listagem de clientes para o frontend.
- [x] Definir os contratos OpenAPI da API: campos, operações, validações, erros e paginação em [openapi.yaml](./openapi.yaml).
- [x] Definir a política de concorrência, incluindo último salvamento, salvamento após cancelamento e repetição de envio com resultado desconhecido.
- [x] Definir o procedimento de intervenção manual para aceite identificado com falha de atualização do status, mantendo todo acesso ao banco via API.
- [x] Definir configuração por ambiente, incluindo URL da API, API key administrativa e chave do Resend, sem incluir segredos no repositório.

**Conclusão:** contratos e regras estão coerentes com a especificação e as decisões registradas.

## Milestone 2 — Estrutura e ambiente local

**Depende de:** milestone 1.

- [x] Criar a estrutura Next.js 15/React/TypeScript e o projeto AWS SAM para Node.js 24.
- [ ] Configurar build, verificação de tipos, lint e testes com comandos documentados.
- [ ] Configurar execução local com SAM CLI e DynamoDB Local.
- [ ] Implementar e documentar as variáveis de ambiente de local e produção, com falha explícita para configuração obrigatória ausente e sem versionar segredos.
- [ ] Reproduzir a validação da API key administrativa no ambiente local e configurar a proteção e as origens CORS de produção conforme o plano.
- [ ] Criar template SAM com uma única tabela DynamoDB, chaves e índices necessários aos acessos definidos.
- [ ] Configurar API Gateway e Lambdas sem integração direta do API Gateway com o DynamoDB; o frontend acessa somente a API.

**Conclusão:** frontend e API iniciam localmente, e o template e as verificações básicas são executáveis sem deploy.

## Milestone 3 — Cadastros e persistência

**Depende de:** milestones 1 e 2.

- [ ] Implementar criação e consulta de técnicos e clientes, incluindo listagem de clientes para seleção.
- [ ] Validar códigos de até cinco caracteres, prefixo de técnico com dois caracteres e campos obrigatórios dos cadastros.
- [ ] Proteger as operações administrativas de cadastro com API key, conforme o contrato.
- [ ] Implementar acesso à tabela única para técnicos, clientes, OSs e reserva da combinação não cancelada.
- [ ] Garantir, com transação/escrita condicional, no máximo uma OS não cancelada por técnico, cliente e data, inclusive em criação concorrente.
- [ ] Testar cadastros, códigos inválidos, unicidade concorrente e liberação da reserva somente após cancelamento.

**Conclusão:** cadastros e persistência funcionam localmente e as regras de unicidade são verificadas por testes.

## Milestone 4 — Regras e API de apontamento

**Depende de:** milestone 3.

- [ ] Implementar data e horário no fuso de São Paulo e arredondamento para `00`, `15`, `30` e `45`, incluindo os limites de cinco minutos e de meia-noite.
- [ ] Implementar criação e atualização parcial de OS, validando o técnico cadastrado e preservando a data imutável.
- [ ] Gerar UUID interno e código de referência pelo prefixo do técnico e dia da OS.
- [ ] Permitir múltiplos intervalos, inclusive incompletos no rascunho, e salvar hora de fechamento sem encerrar a OS ou enviar e-mail.
- [ ] Implementar consulta da OS não cancelada por técnico, cliente e data e consulta paginada por mês/ano obrigatório, com técnico e cliente opcionais, incluindo status e OSs canceladas.
- [ ] Impedir edição e reabertura de OS fechada ou cancelada; permitir cancelamento de OS fechada no fluxo apropriado.
- [ ] Testar criação após cancelamento, bloqueio após fechamento, validações de data/horário e paginação.

**Conclusão:** a API permite apontar e consultar OSs, preservando as regras de identidade, status e horário.

## Milestone 5 — Fechamento, cancelamento e notificações

**Depende de:** milestones 1 e 4.

- [ ] Validar campos obrigatórios, início e fim de cada intervalo, ordem dos horários, limites e sobreposição dos intervalos no fechamento.
- [ ] Calcular o total diário descontando os intervalos.
- [ ] Integrar o Resend com remetente `noreply@menumvip.com.br`, envio ao cliente e cópia ao técnico.
- [ ] Montar e-mail de fechamento com referência, técnico, data, horários, intervalos, total e texto da OS.
- [ ] Implementar cancelamento de OS aberta ou fechada, com motivo obrigatório e e-mail contendo técnico, data, motivo e `OS CANCELADA`.
- [ ] Aplicar a estratégia de concorrência e repetição definida no milestone 1; manter o status e, no fechamento, a hora informada em caso de falha de envio, permitindo nova tentativa.
- [ ] Implementar revisão manual via API administrativa: consulta paginada, bloqueio da OS, verificação declarada e justificativa, conclusão sem reenvio ou liberação de nova tentativa, preservando apenas a resolução mais recente.
- [ ] Testar sucesso, falha e repetição das operações, inclusive concorrência, resultado desconhecido e falha de persistência após envio.
- [ ] Testar ambas as resoluções manuais, repetição e conflitos, bloqueio de alterações e acesso administrativo por API key.

**Conclusão:** fechamento e cancelamento respeitam as validações, notificações e regras de status, com falhas informadas.

## Milestone 6 — Interface móvel

**Depende de:** milestones 4 e 5.

- [ ] Criar página principal com código do técnico digitado, lista de clientes, data inicial de São Paulo e acesso aos seis fluxos.
- [ ] Salvar somente os últimos códigos de técnico e cliente no navegador e restaurá-los na abertura.
- [ ] Criar tela de abertura com data selecionada e horário atual arredondado para nova OS.
- [ ] Criar telas de intervalos e texto, permitindo salvar e editar apontamentos de OS aberta.
- [ ] Criar tela de fechamento com ações separadas de **Salvar** e **Fechar OS**.
- [ ] Criar tela de cancelamento com data e motivo, incluindo OS fechada.
- [ ] Criar consulta paginada por mês/ano obrigatório, com filtros opcionais de técnico e cliente, mostrando OSs e status.
- [ ] Usar seletores separados de hora e minutos; apresentar validações, erros de envio e opção de nova tentativa.
- [ ] Testar os fluxos críticos e a persistência local; validar a usabilidade em navegador de celular.

**Conclusão:** os seis fluxos funcionam de ponta a ponta em interface responsiva.

## Milestone 7 — Preparação de entrega e validação

**Depende de:** milestones 2 a 6.

- [ ] Executar as verificações automatizadas e testes de integração e de ponta a ponta.
- [ ] Documentar execução local, configuração, cadastros via `curl`, implantação e operação.
- [ ] Configurar CI/CD para verificações e preparação de artefatos, sem iniciar deploy automaticamente; qualquer execução de deploy AWS via SAM ou Amplify deve ser feita por uma pessoa humana, conforme [CONSTITUTION.md](./CONSTITUTION.md).
- [ ] Preparar instruções para revisão humana de ambiente, parâmetros, recursos e impacto antes de cada deploy.
- [ ] Uma pessoa humana executa os deploys necessários e valida a integração no ambiente implantado, incluindo Resend e testes manuais no celular.

**Conclusão:** verificações passam, documentação está disponível e o ambiente implantado foi validado por uma pessoa humana.
