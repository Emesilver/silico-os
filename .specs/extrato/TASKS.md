# Tarefas — Extrato mensal de horas

Referências: [SPEC.md](./SPEC.md), [PLAN.md](./PLAN.md) e [CONSTITUTION.md](../../CONSTITUTION.md). As tarefas estão organizadas em milestones, com dependências explícitas.

## Milestone 1 — Consulta pública de técnico

- [x] **1.1** Adicionar `GET /technicians/{code}/summary`, com validação do código e resposta contendo somente código e nome; retornar erros no formato existente para código inválido, cadastro inexistente e falhas.
- [x] **1.2** Configurar a rota como pública no SAM e na segurança local, mantendo a consulta administrativa existente protegida e inalterada.
- [x] **1.3** Documentar a operação e suas respostas em [openapi.yaml](../../openapi.yaml).
- [x] **1.4** Testar sucesso, dados expostos, código inválido, cadastro inexistente, falhas e preservação da proteção administrativa.

**Conclusão:** o frontend pode consultar nomes e validar técnicos sem receber dados de contato ou chave administrativa.

## Milestone 2 — Dados e cálculos do extrato

**Depende de:** milestone 1 para a integração da consulta de técnicos.

- [x] **2.1** Ampliar o cliente da API para consultar o resumo de técnico e validar sua resposta; consultar uma vez cada código distinto necessário ao recebimento.
- [x] **2.2** Buscar todas as páginas de OSs com os filtros de cliente e mês/ano e, no pagamento, técnico. Detectar cursor repetido ou inválido e falhas de página, sem apresentar dados parciais como resultado completo.
- [x] **2.3** Contar todos os rascunhos correspondentes, inclusive sem abertura; bloquear a geração quando houver rascunhos e, caso contrário, selecionar apenas OSs fechadas.
- [x] **2.4** Reutilizar ou extrair a lógica de fechamento necessária para validar horários e intervalos e calcular minutos por OS. Rejeitar dados inválidos em vez de assumir duração zero.
- [x] **2.5** Somar minutos e calcular subtotal, imposto e total sem perda de precisão intermediária; formatar horas e minutos e valores em reais com duas casas decimais.
- [x] **2.6** Ler `NEXT_PUBLIC_EXTRATO_IMPOSTO_PERCENTUAL` como percentual decimal finito e não negativo, sem valor padrão. Sinalizar configuração ausente ou inválida no recebimento, sem bloquear pagamento ou outros fluxos.
- [x] **2.7** Testar paginação, filtros, bloqueio, rascunhos sem abertura, OSs canceladas, erros de consulta e cadastros ausentes; testar durações, intervalos inválidos, frações de hora, valor zero, imposto decimal e arredondamento.

**Conclusão:** os dados e cálculos cobrem todas as páginas e não produzem resultado válido diante de falhas ou rascunhos correspondentes.

## Milestone 3 — Página de extrato

**Depende de:** milestones 1 e 2.

- [x] **3.1** Criar a rota estática `/extrato`, acessível por URL direta e atualização, com as opções de recebimento e pagamento, sem adicionar link à página principal.
- [x] **3.2** Reutilizar a seleção de clientes e solicitar mês/ano e cliente em ambos os modos, valor da hora no recebimento e seleção de técnico cadastrado no pagamento; validar entradas e apresentar carregamento e erros.
- [x] **3.3** Ao gerar, verificar os rascunhos de acordo com os filtros da modalidade. Se houver, destacar a mensagem exata do SPEC com a contagem e ocultar lista, totais, valores e referências, inclusive de uma geração anterior.
- [x] **3.4** Apresentar as OSs fechadas em ordem crescente de data e o total de horas. Incluir nome do técnico, valor da hora, subtotal, imposto e total no recebimento; não calcular valores no pagamento.
- [x] **3.5** Concatenar referências do recebimento com `, `, na ordem exibida e sem remover repetições; implementar cópia com indicação de sucesso ou falha e sem oferecer cópia para lista vazia.
- [x] **3.6** Mostrar ausência de resultados e zero horas quando não houver rascunhos nem OSs fechadas. Limpar resultados ao alterar filtros, trocar de modo ou gerar novamente e impedir que respostas antigas sobrescrevam a seleção atual.
- [x] **3.7** Seguir os padrões visuais e de acessibilidade existentes, com rótulos, mensagens perceptíveis e apresentação adequada em celular.
- [x] **3.8** Testar acesso direto, validação, ambos os modos, filtros, ordenação, nomes, totais, ausência de resultados, falhas, bloqueio, limpeza e respostas obsoletas; testar referências repetidas e sucesso e falha da cópia.

**Conclusão:** os dois extratos atendem ao SPEC, sem apresentar resultados parciais ou desatualizados por respostas anteriores da interface.

## Milestone 4 — Documentação e validação

**Depende de:** milestones 1, 2 e 3.

- [ ] **4.1** Atualizar o exemplo de ambiente e a documentação do frontend com o percentual de imposto, configuração local e no Amplify, necessidade de novo build e limitação de consistência eventual da consulta.
- [ ] **4.2** Executar os testes direcionados, verificação de tipos e lint dos projetos alterados, além do build do frontend; executar build SAM local e testes de integração com DynamoDB Local quando necessários e disponíveis.
- [ ] **4.3** Validar os critérios de aceitação do SPEC, incluindo paginação completa, mensagem de bloqueio, cálculos, cópia e acesso direto à rota.
- [ ] **4.4** Registrar falhas ou verificações não executadas e seus motivos. Não executar deploy: a revisão e qualquer implantação na AWS são responsabilidade de uma pessoa humana.

**Conclusão:** documentação e verificações pertinentes estão concluídas, ou suas limitações estão registradas.
