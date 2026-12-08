# Spec Delta

## Purpose

Define como um pedido da fila vira uma transação na biblioteca da Sipag e como o retorno da biblioteca vira o desfecho enviado à API, para pagamento, estorno e Pix, nos terminais Sunmi P2 e X990/DX8000/A960.

## ADDED Requirements

### Requirement: Seleção do provider por terminal
O app SHALL escolher a biblioteca pelo fabricante/modelo do aparelho: Sunmi → POS7 API (P2); Gertec, Ingenico ou PAX → API X990. A configuração SHALL permitir forçar `pos7`, `apix990` ou `simulado`. O app SHALL informar `terminalModel` como `P2`, `X990`, `X990PRO`, `DX8000` ou `A960`.

#### Scenario: Aparelho desconhecido sem override
- **WHEN** o fabricante não é reconhecido e não há override
- **THEN** o app não retira pedidos e mostra "Terminal não suportado — escolha o provider em Configuração"

### Requirement: Mapeamento do pedido para a biblioteca
O app SHALL mapear `transactionType` `CREDIT→CREDITO`, `DEBIT→DEBITO`, `VOUCHER→VOUCHER`, `INSTANT_PAYMENT→PIX`; `installmentType` `NONE→AVISTA`, `MERCHANT→PARCELADOLOJA`, `ISSUER→PARCELADOEMISSAOR` com `installmentCount` (2..99 no parcelado). O identificador de parceiro SHALL ser derivado do `id` do pedido de forma determinística, e o app SHALL sempre pedir à Sipag a impressão do comprovante (`receipt = true`).

#### Scenario: Crédito parcelado loja em 3x
- **WHEN** chega `{transactionType: CREDIT, installmentType: MERCHANT, installmentCount: 3, amountCents: 15990}`
- **THEN** a biblioteca X990 recebe `product CREDITO`, `CreditInfo(PARCELADOLOJA, 3)` e `amount "159,90"`

#### Scenario: Parcelado com contagem inválida
- **WHEN** chega `installmentType: ISSUER` com `installmentCount` ausente ou fora de 2..99
- **THEN** o app não aciona a biblioteca e envia `status: error` com `displayMessage` explicando

### Requirement: Formato do valor e do à vista por biblioteca
Na API X990 o valor SHALL ir como texto com vírgula decimal e sem separador de milhar, e o crédito à vista como `CreditInfo(AVISTA, 0)`. Na POS7 o valor SHALL ir como texto em centavos, o à vista com 1 parcela e sem modo de parcelamento, e o Pix como pagamento com produto Pix.

#### Scenario: Valor acima de mil reais na X990
- **WHEN** chega `{transactionType: CREDIT, installmentType: NONE, amountCents: 123456}`
- **THEN** a biblioteca X990 recebe `amount "1234,56"` e `CreditInfo(AVISTA, 0)`

#### Scenario: Débito à vista no P2
- **WHEN** chega `{transactionType: DEBIT, amountCents: 1000}`
- **THEN** a POS7 recebe tipo pagamento, produto débito, valor `"1000"`, 1 parcela e nenhum modo de parcelamento

### Requirement: Mapeamento do retorno para o desfecho
O app SHALL enviar `approved` quando a biblioteca aprovar, `declined` quando recusar, `canceled` quando o operador cancelar ou a interação expirar, e `error` em exceção ou erro técnico. Os campos do desfecho SHALL usar os nomes do contrato (`authorizationCode`, `nsu`, `rrn`, `brand`, `panMasked`, `installmentCount`, `pixId`, `pixEndToEndId`, `merchantId`, `responseCode`, `displayMessage`, `terminalModel`), preenchidos quando a biblioteca os devolver.

#### Scenario: NSU por família
- **WHEN** a cobrança é aprovada
- **THEN** no P2 `nsu` recebe o STAN e `rrn` o RRN devolvidos pela biblioteca; na X990 `nsu`, `rrn` e `panMasked` são lidos das linhas do comprovante que vêm no retorno ("NSU:", "RRN:" e o final do cartão), porque o `transactionID` do retorno é o TID e não o NSU

#### Scenario: Aprovada na X990 sem comprovante no retorno
- **WHEN** a X990 devolve aprovado sem linhas de comprovante
- **THEN** `nsu` recebe o `transactionID` e `rrn` não é enviado

#### Scenario: Negada na X990
- **WHEN** a X990 devolve `result` "DENIED" com um erro cuja descrição é a negativa da transação
- **THEN** o app envia `status: declined` com a descrição do erro em `displayMessage`, mesmo que o retorno traga `authorizationCode`

#### Scenario: Cancelado pelo operador na X990
- **WHEN** a X990 devolve `result` "DENIED" com o erro de código `-2101` ("Cancelado")
- **THEN** o app envia `status: canceled`

#### Scenario: Cartão aprovado sem código de autorização
- **WHEN** a biblioteca devolve aprovado de cartão sem código de autorização
- **THEN** o app envia `status: error` com `displayMessage` "Aprovado sem código de autorização — confira na maquineta" em vez de `approved`

#### Scenario: Pix aprovado sem E2E
- **WHEN** a biblioteca devolve Pix aprovado sem `pixEndToEndId`
- **THEN** o app envia `status: error` com a mesma orientação

#### Scenario: Desfecho do P2 vem do código de resposta
- **WHEN** a POS7 devolve o resultado com resposta `1` (negada) e estado do aplicativo `0` (pronto)
- **THEN** o app envia `status: declined`, sem tratar o estado do aplicativo como aprovação

#### Scenario: Resposta do P2 de outra transação
- **WHEN** a POS7 devolve um resultado cujo identificador não é o enviado na cobrança
- **THEN** o app descarta a resposta e envia `status: error` orientando conferência na maquineta

#### Scenario: Falha de integração na X990
- **WHEN** a biblioteca X990 devolve `integrationError` ou um texto de erro em vez do resultado
- **THEN** o app envia `status: error` com a mensagem recebida em `displayMessage`

#### Scenario: PAN completo devolvido pela lib
- **WHEN** a biblioteca devolve `maskedPan` "5000********1234"
- **THEN** `panMasked` enviado é "1234"

### Requirement: Espera do fim da tela da Sipag
O app SHALL considerar a cobrança concluída somente quando tiver recebido o retorno da biblioteca **e** o app tiver voltado ao primeiro plano (o app de pagamento Sipag encerrou a exibição), com um limite de segurança de 15 s após o retorno para não travar.

#### Scenario: Retorno por arquivo antes da tela fechar
- **WHEN** a API X990 entrega o resultado enquanto o app Sipag ainda exibe o comprovante
- **THEN** o app guarda o resultado e só envia o `/result` quando volta ao primeiro plano

### Requirement: Estorno
Para `operation = cancellation` o app SHALL: no P2, estornar cartão informando o `nsu`/`rrn` copiados no pedido; no X990/DX8000/A960, iniciar `CANCELTRANSACTION` sem produto nem valor (a biblioteca não aceita referência da venda) e exibir ao operador valor, NSU, RRN e autorização do alvo (os que o pedido trouxer) para que ele escolha a venda no app Sipag; em Pix (nos dois), estornar por `pixId`. O desfecho SHALL seguir o mesmo `/result`.

#### Scenario: Dica ao operador no estorno de cartão na X990
- **WHEN** chega estorno de cartão de R$ 12,00 com `nsu` "717844", `rrn` "417199900171" e `authorizationCode` "294892"
- **THEN** a tela mostra valor, NSU, RRN e AUT da venda a escolher no app Sipag

#### Scenario: Estorno Pix sem pixId
- **WHEN** chega estorno de `INSTANT_PAYMENT` sem `pixId`
- **THEN** o app envia `status: error` sem acionar a biblioteca

### Requirement: Conferência do estorno de cartão na API X990
No X990/DX8000/A960, quando o estorno de cartão voltar aprovado, o app SHALL conferir o valor do retorno com o `amountCents` do pedido e, se o pedido trouxer `rrn` e o comprovante do retorno trouxer "RRN ORIGINAL", conferir que os dois são iguais (só dígitos). Em qualquer divergência o app MUST NOT enviar `approved`: SHALL enviar `status: error` orientando conferir qual venda foi estornada. O app MUST NOT comparar o código de autorização nem o NSU do retorno, que são do próprio cancelamento.

#### Scenario: Estorno de cartão na X990 com a venda certa
- **WHEN** o estorno de um pedido de R$ 12,00 com `rrn` "417199900171" volta aprovado com valor `"000000001200"` e comprovante com "RRN ORIGINAL:  417199900171"
- **THEN** o app envia `status: approved`

#### Scenario: Operador estornou outra venda de mesmo valor na X990
- **WHEN** o estorno de um pedido de R$ 12,00 com `rrn` "417199900171" volta aprovado com valor `"000000001200"` e comprovante com "RRN ORIGINAL:  417199900999"
- **THEN** o app envia `status: error` com `displayMessage` dizendo que o RRN da venda estornada difere do pedido

#### Scenario: Pedido de estorno sem rrn
- **WHEN** o estorno de um pedido de R$ 12,00 sem `rrn` volta aprovado com valor `"000000001200"` e qualquer "RRN ORIGINAL"
- **THEN** o app envia `status: approved` (conferência só por valor)

#### Scenario: Retorno do estorno sem RRN ORIGINAL
- **WHEN** o estorno de um pedido com `rrn` volta aprovado com o valor do pedido e sem comprovante no retorno
- **THEN** o app envia `status: approved` (conferência só por valor)

#### Scenario: Operador estornou venda de outro valor na X990
- **WHEN** o estorno de um pedido de R$ 159,90 volta aprovado com valor `"20,00"`
- **THEN** o app envia `status: error` com `displayMessage` dizendo que o valor estornado difere do pedido

#### Scenario: AUT e NSU do retorno não são comparados
- **WHEN** o estorno volta aprovado com `authorizationCode` e NSU diferentes dos do pedido, valor igual e "RRN ORIGINAL" igual ao `rrn` do pedido
- **THEN** o app envia `status: approved`

### Requirement: Pré-requisitos do aparelho para a API X990
A biblioteca X990 devolve o resultado por arquivo em armazenamento compartilhado. No X990/DX8000/A960 com Android 11 ou superior, o app SHALL verificar a permissão "Gerenciar todos os arquivos" antes de retirar pedidos; sem ela, MUST NOT retirar pedidos nem acionar a biblioteca. O app SHALL também recusar a cobrança com `status: error` quando o app de pagamento da Sipag não estiver instalado, e SHALL repassar à biblioteca os eventos de retomada e de resposta de permissão da tela principal.

#### Scenario: Permissão de arquivos ausente
- **WHEN** o terminal X990 não tem "Gerenciar todos os arquivos" concedida
- **THEN** o app não consulta a fila e mostra que a maquineta não está pronta, com o motivo

#### Scenario: Permissão concedida depois
- **WHEN** o técnico concede a permissão e volta ao app
- **THEN** o app volta a retirar pedidos sem reinício

#### Scenario: App de pagamento Sipag ausente
- **WHEN** um pedido é retirado e o app de pagamento da Sipag não está instalado
- **THEN** o app envia `status: error` com `displayMessage` informando a ausência, sem ficar esperando retorno

### Requirement: Pix em processamento no P2
No P2, se a biblioteca devolver Pix "em processamento", o app SHALL consultar a situação periodicamente (até 2 min), usando um identificador de transação novo a cada consulta, antes de enviar o desfecho; esgotado o prazo, SHALL enviar `error` orientando conferência na maquineta.

#### Scenario: Pix confirmado após consulta
- **WHEN** o Pix volta em processamento e a consulta seguinte retorna aprovado
- **THEN** o app envia `approved` com `pixId` e `pixEndToEndId`
