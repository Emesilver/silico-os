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

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Implantação

O frontend será implantado no Amplify. Todo deploy deve ser executado por uma
pessoa humana, conforme [CONSTITUTION.md](../CONSTITUTION.md).
