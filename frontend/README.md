This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Configuração local

Copie `.env.example` para `.env.local` se ele ainda não existir e configure
`NEXT_PUBLIC_API_BASE_URL` com a URL da API. O valor local de exemplo é
`http://localhost:3001`; em produção, disponibilize a URL do API Gateway ao
build e à inicialização do Next.js no Amplify. Esta variável é pública e é
incorporada ao build: não coloque credenciais nela. Alterações na URL exigem
novo build.

```bash
test -e .env.local || cp .env.example .env.local
```

Uma URL ausente ou inválida interrompe a inicialização do Next.js.

## Verificações locais

Com Node.js 24 e as dependências instaladas (`npm ci`), execute:

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

O Jest está configurado para testes de componentes React com jsdom e
`@testing-library/react`.

## Uso

Inicie o frontend com a API disponível:

```bash
npm run dev
```

Abra `http://localhost:3000`. Informe o código do técnico, selecione o cliente
e a data e escolha um dos seis fluxos. A consulta mensal aceita filtros
opcionais e permite carregar mais resultados. A tela de fechamento tem
ações separadas para salvar a hora e fechar a OS. O frontend converte o código
do técnico para maiúsculas na seleção e na consulta.

Ao salvar a abertura ou os intervalos, o sistema retorna à página inicial e
mantém a data selecionada. Novos intervalos sugerem a hora atual arredondada;
intervalos com início salvo e sem fim sugerem a hora atual para o fim. Os
horários sugeridos podem ser alterados ou limpos antes de salvar.
Ao abrir uma OS, o sistema avisa se já houver uma OS em rascunho ou fechada
para o técnico, cliente e data selecionados.

Apenas os últimos códigos de técnico e cliente são salvos em `localStorage`;
nenhum texto ou intervalo da OS é armazenado nele. O frontend usa somente
operações públicas e não recebe a API key administrativa.

Fechar ou cancelar envia uma notificação real, inclusive no ambiente local.
Confirme os destinatários antes de testar. Se o resultado for desconhecido,
consulte o estado e confirme o risco de duplicidade antes de repetir. Uma OS
em revisão manual permanece bloqueada até a resolução administrativa.

## Implantação

O frontend será implantado no Amplify. Todo deploy deve ser executado por uma
pessoa humana, conforme [CONSTITUTION.md](../CONSTITUTION.md).
