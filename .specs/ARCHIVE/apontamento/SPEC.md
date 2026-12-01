# Especificação simplificada — Apontamento de OS

## Objetivo

Criar uma aplicação web para apontamento simples de ordens de serviço (OS), operada principalmente pelo navegador do celular. O frontend será desenvolvido em Next.js com React.

O backend será desenvolvido com AWS SAM e disponibilizará uma API REST para armazenar as informações no DynamoDB. O detalhamento técnico será feito posteriormente.

## Regras gerais

- Para cada combinação de técnico, cliente e data, haverá no máximo uma OS que não esteja cancelada. Após um cancelamento, poderá ser criada outra OS para a mesma combinação; podem existir várias OSs canceladas nessa combinação.
- Cada OS terá um código de referência formado pelo prefixo do técnico concatenado ao dia da data da OS, com dois dígitos. Por exemplo, prefixo `ES` no dia 1 gera `ES01`; prefixo `NT` no dia 29 gera `NT29`. Esse código não substitui a combinação de técnico, cliente e data para identificar a OS.
- A OS deve começar e terminar no mesmo dia, considerando o fuso horário de São Paulo.
- A data faz parte da chave da OS e não pode ser alterada após sua criação.
- Os horários serão informados em campos selecionáveis separados para hora e minutos, com as opções de minutos 00, 15, 30 e 45.
- Ao arredondar um horário, até cinco minutos após uma dessas opções, usa-se a opção anterior; depois de cinco minutos, usa-se a próxima. Por exemplo, 10:05 passa a 10:00 e 10:06 passa a 10:15.
- Se o arredondamento resultar em 00:00 do dia seguinte, usar 23:45 do dia da OS.
- É possível salvar uma OS sem preencher todos os campos, mas o código do técnico deve ser informado e validado. Para fechá-la, são obrigatórios data, hora de abertura, hora de fechamento e texto da OS.
- Uma OS fechada não pode ser alterada nem reaberta, mas pode ser cancelada.
- Uma OS cancelada permanece apenas para consulta: não pode ser alterada nem reaberta.
- Nesta primeira versão, não haverá autenticação nem histórico de alterações.

## Página principal

A página principal deve permitir:

- Digitar o código do técnico responsável pelo apontamento, em vez de selecioná-lo em uma lista.
- Selecionar o cliente em uma lista de clientes cadastrados.
- Informar a data para selecionar a OS.
- Acessar as opções **Abrir OS**, **Apontar Intervalo**, **Texto OS**, **Fechar OS**, **Cancelar OS** e **Consultar OSs**.

Após informar um técnico e selecionar um cliente, a página deve abrir com o último código de técnico e cliente preenchidos, lembrados apenas no navegador local.

Ao salvar uma OS, validar se o código do técnico corresponde a um técnico cadastrado. Se o código for inválido, informar o usuário e não salvar a OS.

Para a combinação informada de técnico, cliente e data, uma OS existente que não esteja fechada nem cancelada pode ter seus campos alterados, exceto a data. Se não existir uma OS não cancelada para essa combinação, uma nova será criada. Uma OS cancelada não impede a criação de uma nova para a mesma combinação.

## Fluxos

```mermaid
flowchart TD
    Inicio["Página principal: técnico, cliente e data"]
    Inicio --> Abrir["Abrir OS"]
    Inicio --> Intervalo["Apontar Intervalo"]
    Inicio --> Texto["Texto OS"]
    Inicio --> Fechar["Fechar OS"]
    Inicio --> Cancelar["Cancelar OS"]
    Inicio --> Consultar["Consultar OSs"]

    Abrir --> Salvar["Salvar apontamentos"]
    Intervalo --> Salvar
    Texto --> Salvar
    Fechar --> SalvarHora["Salvar hora de fechamento"]
    Fechar --> Validar["Validar e fechar OS"]
    Validar --> EmailFechamento["Enviar e-mail de fechamento"]
    EmailFechamento -->|Enviado e status salvo| Fechada["OS fechada"]
    EmailFechamento -->|Falha confirmada no envio| Falha["Informar falha e permitir nova tentativa"]
    EmailFechamento -->|Enviado, mas status não salvo| Incerta["Informar situação incerta e exigir intervenção manual"]
    EmailFechamento -->|Resultado desconhecido| Desconhecida["Avisar risco de duplicidade e permitir tentativa solicitada"]

    Cancelar --> Motivo["Informar data e motivo"]
    Motivo --> EmailCancelamento["Enviar e-mail de cancelamento"]
    EmailCancelamento -->|Enviado e status salvo| Cancelada["OS cancelada"]
    EmailCancelamento -->|Falha confirmada no envio| Falha
    EmailCancelamento -->|Enviado, mas status não salvo| Incerta
    EmailCancelamento -->|Resultado desconhecido| Desconhecida
```

### Abrir OS

Em uma página própria, mostrar a data selecionada e permitir informar ou alterar o horário de abertura da OS. A data de seleção deve vir preenchida com a data atual; para uma nova OS, o horário de abertura deve vir preenchido com o horário atual, arredondado conforme a regra acima.

### Apontar Intervalo

Em uma página própria, permitir informar ou alterar os horários inicial e final dos intervalos. Uma OS pode ter mais de um intervalo no mesmo dia. É possível salvar um intervalo com apenas início ou apenas fim, mas ambos são obrigatórios para fechar a OS.

### Texto OS

Em uma tela própria, permitir informar ou alterar o texto da OS.

### Fechar OS

Em uma tela própria, solicitar a hora final da OS e apresentar dois botões:

- **Salvar**: salva a hora de fechamento, sem encerrar a OS nem enviar e-mail.
- **Fechar OS**: salva a hora de fechamento informada, envia um e-mail ao cliente, com cópia ao técnico, por meio do Resend e encerra a OS. Se o envio falhar, a OS não deve ser fechada e a hora informada permanece salva, permitindo uma nova tentativa.

Ao solicitar o fechamento, validar que:

- A hora de fechamento é posterior à hora de abertura.
- Cada intervalo tem início e fim.
- O início de cada intervalo é anterior ao seu fim.
- Cada intervalo está entre a abertura e o fechamento da OS.
- Os intervalos não se sobrepõem.

O total de horas do dia é o período entre abertura e fechamento, descontados os intervalos.

O e-mail deve conter código de referência, nome do técnico, data, horários de abertura, intervalos e fechamento, total de horas do dia e texto da OS. Em caso de falha no envio, informar o usuário na tela.

Se o aceite do e-mail pelo Resend e a falha de atualização do status forem identificados, informar que a situação é incerta e exigir intervenção manual antes de nova tentativa. Se o resultado do envio não puder ser identificado, informar o risco de e-mail duplicado e permitir nova tentativa solicitada pelo usuário, sem reenvio automático.

Enquanto aguarda intervenção manual, a OS pode ser consultada, mas não alterada, fechada ou cancelada. A pessoa responsável deve verificar o envio no Resend e registrar uma justificativa por meio da API administrativa. Ela pode concluir a operação sem reenviar o e-mail ou liberar uma nova tentativa, mantendo o status atual e ciente do risco de duplicidade. Será mantida apenas a justificativa da intervenção mais recente por OS, sem histórico completo.

### Cancelar OS

Solicitar a data da OS a cancelar e o motivo obrigatório, considerando o técnico e o cliente selecionados. Permitir cancelar uma OS fechada e enviar um e-mail ao cliente, com cópia ao técnico, via Resend. A mensagem deve informar o técnico, a data, o motivo e o texto **OS CANCELADA**. Se o envio falhar, informar o usuário na tela e manter o status da OS, para que ele possa tentar novamente.

Se o aceite do e-mail pelo Resend e a falha de atualização do status forem identificados, informar que a situação é incerta e exigir intervenção manual antes de nova tentativa. Se o resultado do envio não puder ser identificado, informar o risco de e-mail duplicado e permitir nova tentativa solicitada pelo usuário, sem reenvio automático.

O mesmo procedimento administrativo e bloqueio de alterações aplicam-se ao cancelamento.

### Consultar OSs

Solicitar mês/ano obrigatório e, opcionalmente, código do técnico e cliente. Apresentar a lista paginada de OSs e seus respectivos status, filtrada pelos campos informados.

## Cadastros

- A API terá endpoints de cadastro de técnicos e de clientes, utilizáveis diretamente com ferramentas como `curl`. Não será criado frontend para esses cadastros nesta versão.
- Os códigos de técnico e cliente terão no máximo cinco caracteres. O código do técnico deve ser validado contra o cadastro ao salvar uma OS.
- O registro de técnico deve conter código, nome, e-mail para receber cópia das notificações e prefixo de dois caracteres para o código de referência da OS.
- O registro de cliente no DynamoDB deve conter nome do cliente, responsável e e-mail para notificações.

