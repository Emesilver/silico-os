# Plano de implementação — Extrato mensal de horas

Este plano implementa as regras de [SPEC.md](./SPEC.md) na aplicação existente.

## 1. Escopo e decisões

- Criar a página `/extrato`, acessível diretamente, sem alterar a navegação da página principal nem adicionar autenticação.
- Reutilizar a consulta mensal de OSs e a seleção de clientes existentes. O técnico do extrato para pagamento será selecionado em uma lista de técnicos cadastrados e validado contra o cadastro.
- Usar a consulta atual, que lê índices secundários do DynamoDB com **consistência eventual**, conforme decisão do solicitante. Uma OS recém-criada ou alterada pode demorar a aparecer atualizada; a paginação também não constitui um retrato imutável. A verificação, a contagem e o extrato refletem os dados retornados pela consulta, sem garantia de estado instantâneo durante alterações concorrentes.
- Não criar registros financeiros nem modificar OSs. A execução de deploy para AWS continua sendo responsabilidade de uma pessoa humana, conforme [CONSTITUTION.md](../../CONSTITUTION.md).

## 2. Acesso aos dados

1. Reutilizar `GET /service-orders` com `year`, `month` e `clientCode`; acrescentar `technicianCode` no extrato para pagamento. Buscar todas as páginas, seguindo `nextCursor` até `null`, sem filtrar status na requisição.
2. Detectar cursor repetido ou inválido e tratar falhas de qualquer página como erro, sem publicar contagem ou extrato parcial. Não impor limite adicional de OSs por mês.
3. Após carregar todas as páginas, contar OSs com status `rascunho`, inclusive as sem horário de abertura. Se a contagem for positiva, exibir a mensagem exata definida no SPEC e não gerar o extrato; caso contrário, usar somente as OSs `fechada`.
4. As OSs retornadas já possuem código do técnico, referência, data, horários e intervalos. Para obter nomes e validar o código informado no pagamento, adicionar `GET /technicians/{code}/summary`, público, que retorna somente `{ code, name }`, sem e-mail ou prefixo. Manter a consulta administrativa existente protegida e inalterada.
5. Na API, adicionar validação do código, respostas de erro no formato existente, evento SAM público e exceção correspondente na segurança local. Documentar o novo endpoint no contrato OpenAPI. Para recebimento, consultar uma vez cada código de técnico distinto entre as OSs fechadas; se algum cadastro não existir ou a consulta falhar, informar o erro e não apresentar resultado incompleto.
6. Listar os técnicos para seleção por `GET /technicians`, retornando apenas código e nome. Consultar o índice `GSIProfiles`, com `SK` como partição e `PK` como ordenação, usando `SK = PROFILE` e o prefixo `TECH#`. O índice é preenchido a partir dos dados existentes, tem consistência eventual e indexa todos os itens da tabela, com custos adicionais de escrita e armazenamento.

## 3. Cálculo e configuração

1. Calcular a duração de cada OS em minutos: fechamento menos abertura menos intervalos. Reaproveitar a regra de validação e cálculo do fechamento, extraindo a lógica compartilhada no frontend quando necessário; rejeitar horários ausentes, inválidos, intervalos inválidos ou sobrepostos em uma OS fechada, sem converter dados inválidos em zero.
2. Somar minutos inteiros e apresentá-los em horas e minutos. Para cálculo monetário, usar o total de minutos dividido por 60, sem arredondar a duração intermediária.
3. Configurar `NEXT_PUBLIC_EXTRATO_IMPOSTO_PERCENTUAL` no frontend. É um percentual público, incorporado ao build do Next.js, não uma credencial; `10` representa 10%. Validar como número decimal finito e não negativo, sem valor padrão. Ausência ou configuração inválida deve produzir erro explícito ao gerar recebimento, sem impedir o extrato de pagamento nem os fluxos existentes.
4. Calcular subtotal, imposto e total conforme o SPEC, preservando precisão decimal nos cálculos intermediários e arredondando os valores exibidos para duas casas decimais. Formatar valores em reais. O valor da hora deve ser validado como numérico e não negativo, inclusive zero.
5. Atualizar o exemplo de ambiente e a documentação do frontend com configuração local e no Amplify, necessidade de novo build ao alterar a variável e a limitação de consistência eventual.

## 4. Interface e fluxo

1. Criar uma rota estática `frontend/src/app/extrato/page.tsx`, que terá prioridade sobre a rota dinâmica existente, com opções de recebimento e pagamento.
2. Reutilizar os componentes e carregamento paginado de clientes. Solicitar mês/ano e cliente em ambos os modos, valor da hora no recebimento e seleção do técnico no pagamento.
3. Validar entradas antes da consulta e indicar carregamento. Ao mudar os filtros, trocar de modo ou iniciar nova geração, limpar o resultado anterior; impedir que respostas antigas sobrescrevam a seleção atual.
4. Se houver rascunhos correspondentes, destacar a mensagem do SPEC com a contagem completa e não exibir lista, totais, valores ou referências de gerações anteriores. Se não houver rascunhos nem OSs fechadas, indicar ausência de resultados e apresentar zero horas.
5. Mostrar as OSs fechadas em ordem crescente de data, com os campos de cada modalidade. Mostrar total de horas em ambas; no recebimento, incluir nome do técnico, valores, imposto e lista de referências.
6. Concatenar as referências na ordem exibida, com `, `, preservando repetições. Copiar apenas essa lista para a área de transferência, informando sucesso ou falha; não oferecer cópia quando estiver vazia.
7. Usar os padrões visuais e de acessibilidade existentes, com rótulos, mensagens perceptíveis e funcionamento em celular.

## 5. Verificação

- **API:** testar consulta pública resumida, código inválido, cadastro inexistente e falhas; confirmar que o endpoint administrativo continua protegido e que somente código e nome são expostos.
- **Cálculo:** testar intervalos, frações de hora, múltiplas OSs, valor zero, imposto decimal e arredondamento; rejeitar horários e intervalos inválidos e imposto ausente ou inválido.
- **Interface:** testar acesso direto, validação dos filtros, ambos os tipos, correspondência de cliente/mês/técnico, ordenação, nomes, ausência de resultados e estados de carregamento e erro.
- **Bloqueio:** testar rascunhos sem abertura, múltiplos rascunhos em páginas diferentes, rascunhos fora dos filtros, OSs canceladas, limpeza de resultado anterior e falha de página ou cursor repetido.
- **Referências:** testar ordem, repetições, separador exato e sucesso/falha da cópia.
- **Concorrência na interface:** testar mudança de filtros e troca de modo durante consulta, sem exibir resposta obsoleta.
- Executar testes direcionados e as verificações pertinentes de tipo e lint dos projetos alterados; validar o build do frontend e, se necessário, o build SAM local, sem executar deploy. Para testes de integração da API, usar DynamoDB Local quando disponível.
