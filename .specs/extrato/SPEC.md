# Especificação — Extrato mensal de horas

## Objetivo

Disponibilizar uma página para o operador consultar as horas de OSs de um cliente em um mês e ano, para recebimento ou pagamento.

## Acesso

- A página deve estar disponível em `/extrato`, inclusive ao digitar a URL diretamente no navegador ou atualizar a página.
- A página deve oferecer as opções **Extrato para recebimento** e **Extrato para pagamento**.
- Nesta versão, o acesso segue o modelo atual da aplicação, sem autenticação. Não é necessário adicionar um link à página principal.

## Regras comuns

- O cliente e o mês/ano são obrigatórios. O mês deve considerar a data da OS, do primeiro ao último dia do mês selecionado, inclusive.
- Ao clicar em **Gerar extrato**, verificar todas as OSs em rascunho que correspondam aos filtros: cliente e mês/ano no recebimento; cliente, mês/ano e técnico no pagamento. Contar também rascunhos sem horário de abertura.
- Se houver uma ou mais OSs em rascunho, abortar a geração e não apresentar a lista nem os totais do extrato, inclusive de uma geração anterior. Exibir em destaque a mensagem **"Ainda existem <n> OS(s) abertas"**, substituindo `<n>` pela quantidade de rascunhos encontrados.
- Somente OSs com status **fechada** entram no extrato. OSs em rascunho ou canceladas não entram.
- A quantidade de horas de cada OS é o tempo entre abertura e fechamento, descontados os intervalos, conforme a regra já usada no fechamento. Somar as durações em minutos e converter para horas sem perder frações.
- As OSs devem ser apresentadas em ordem crescente de data. Cada OS corresponde a uma linha.
- A verificação de rascunhos e o extrato devem considerar todas as OSs que atendam aos filtros, mesmo quando a consulta à API for paginada. Não apresentar uma contagem, lista ou total parcial como resultado completo.
- Se não houver rascunhos nem OSs fechadas para os filtros, informar que não há resultados e mostrar total de zero horas.
- Validar os campos obrigatórios antes da consulta. Em caso de falha na consulta ou de dados inválidos que impeçam o cálculo, informar o erro ao operador, sem apresentar um resultado incompleto como válido.
- Gerar um extrato é uma consulta: não altera as OSs nem registra uma operação de recebimento ou pagamento.

## Extrato para recebimento

### Dados de entrada

- Cliente.
- Mês e ano.
- Valor da hora, em reais, numérico e não negativo.
- Botão **Gerar extrato**.

### Resultado

Para cada OS fechada do cliente no mês selecionado, apresentar:

- Data da OS.
- Referência da OS.
- Nome do técnico.
- Quantidade de horas.

Ao final da lista, apresentar:

- Total de horas.
- Valor da hora, subtotal, percentual e valor do imposto, e valor total para recebimento.
- Lista das referências das OSs exibidas, concatenadas com `, `, na mesma ordem da lista. Cada OS contribui com sua referência, inclusive se houver referências iguais.
- Botão **Copiar**, que copia a lista concatenada para a área de transferência e informa ao operador se a cópia foi concluída ou falhou. Quando não houver OSs, não há referências a copiar.

### Cálculo do valor

- O percentual de imposto deve vir de uma variável de ambiente configurada para a aplicação; não deve ser informado pelo operador no formulário.
- O percentual deve ser numérico e não negativo; `10` representa 10%. Se estiver ausente ou for inválido, informar o erro e não gerar um valor para recebimento.
- Subtotal = total de horas × valor da hora.
- Imposto = subtotal × percentual de imposto / 100.
- Total para recebimento = subtotal + imposto.
- Preservar a precisão das durações e dos cálculos intermediários; apresentar os valores monetários em reais, arredondados para duas casas decimais.

Exemplo: 10 horas, valor da hora de R$ 100,00 e imposto de 10% resultam em subtotal de R$ 1.000,00, imposto de R$ 100,00 e total de R$ 1.100,00.

## Extrato para pagamento

### Dados de entrada

- Cliente.
- Mês e ano.
- Técnico selecionado em uma lista de técnicos cadastrados.
- Botão **Gerar extrato**.

### Resultado

Para cada OS fechada do cliente e técnico selecionados no mês, apresentar:

- Data da OS.
- Referência da OS.
- Quantidade de horas.

Ao final da lista, apresentar o total de horas. Este extrato não solicita valor da hora nem calcula valores ou imposto.

## Critérios de aceitação

- O acesso direto a `/extrato` apresenta as duas opções de extrato.
- No recebimento, na ausência de rascunhos correspondentes, OSs fechadas de diferentes técnicos do cliente e mês aparecem com seus respectivos nomes; OSs de outros clientes ou meses e OSs canceladas não aparecem.
- No pagamento, na ausência de rascunhos correspondentes, somente aparecem OSs fechadas do cliente, mês e técnico selecionados.
- Um ou mais rascunhos correspondentes, inclusive sem horário de abertura e em qualquer página da consulta, impedem a exibição do extrato e produzem a mensagem destacada com a contagem correta. Rascunhos fora dos filtros não bloqueiam a geração.
- Os totais incluem todas as páginas da consulta e descontam os intervalos de cada OS; durações fracionárias são consideradas no cálculo do valor.
- A lista copiada contém as referências das OSs exibidas, separadas exatamente por `, `, inclusive referências repetidas.
- O cálculo do recebimento acrescenta o imposto configurado ao subtotal; configuração de imposto ausente ou inválida é sinalizada, sem valor calculado.
- Campos obrigatórios ausentes, falhas de consulta e falhas de cópia são informados ao operador; uma consulta sem rascunhos nem OSs fechadas apresenta total de zero horas.
