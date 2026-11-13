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
O app SHALL mapear `transactionType` `CREDIT→CREDITO`, `DEBIT→DEBITO`, `VOUCHER→VOUCHER`, `INSTANT_PAYMENT→PIX`; `installmentType` `NONE→AVISTA`, `MERCHANT→PARCELADOLOJA`, `ISSUER→PARCELADOEMISSAOR` com `installmentCount` (1..99); valor em `amountCents` convertido para `"1.234,56"` na API X990 e mantido em centavos na POS7. O identificador de parceiro SHALL ser derivado do `id` do pedido de forma determinística, e o app SHALL sempre pedir à Sipag a impressão do comprovante (`receipt = true`).

#### Scenario: Crédito parcelado loja em 3x
- **WHEN** chega `{transactionType: CREDIT, installmentType: MERCHANT, installmentCount: 3, amountCents: 15990}`
- **THEN** a biblioteca X990 recebe `product CREDITO`, `CreditInfo(PARCELADOLOJA, 3)` e `amount "159,90"`

#### Scenario: Parcelado com contagem inválida
- **WHEN** chega `installmentType: ISSUER` com `installmentCount` ausente ou fora de 2..99
- **THEN** o app não aciona a biblioteca e envia `status: error` com `displayMessage` explicando

### Requirement: Mapeamento do retorno para o desfecho
O app SHALL enviar `approved` quando a biblioteca aprovar, `declined` quando recusar, `canceled` quando o operador cancelar ou a interação expirar, e `error` em exceção ou erro técnico. Os campos do desfecho SHALL usar os nomes do contrato (`authorizationCode`, `nsu`, `rrn`, `brand`, `panMasked`, `installmentCount`, `pixId`, `pixEndToEndId`, `merchantId`, `responseCode`, `displayMessage`, `terminalModel`), preenchidos quando a biblioteca os devolver.

#### Scenario: NSU por família
- **WHEN** a cobrança é aprovada
- **THEN** `nsu` recebe `transactionID` na X990 e o STAN no P2, e `rrn` recebe o RRN no P2

#### Scenario: Cartão aprovado sem código de autorização
- **WHEN** a biblioteca devolve aprovado de cartão sem código de autorização
- **THEN** o app envia `status: error` com `displayMessage` "Aprovado sem código de autorização — confira na maquineta" em vez de `approved`

#### Scenario: Pix aprovado sem E2E
- **WHEN** a biblioteca devolve Pix aprovado sem `pixEndToEndId`
- **THEN** o app envia `status: error` com a mesma orientação

#### Scenario: PAN completo devolvido pela lib
- **WHEN** a biblioteca devolve `maskedPan` "5000********1234"
- **THEN** `panMasked` enviado é "1234"

### Requirement: Espera do fim da tela da Sipag
O app SHALL considerar a cobrança concluída somente quando tiver recebido o retorno da biblioteca **e** o app tiver voltado ao primeiro plano (o app de pagamento Sipag encerrou a exibição), com um limite de segurança de 15 s após o retorno para não travar.

#### Scenario: Retorno por arquivo antes da tela fechar
- **WHEN** a API X990 entrega o resultado enquanto o app Sipag ainda exibe o comprovante
- **THEN** o app guarda o resultado e só envia o `/result` quando volta ao primeiro plano

### Requirement: Estorno
Para `operation = cancellation` o app SHALL: no P2, estornar cartão por `refundId` com o `nsu`/`rrn` copiados no pedido; no X990/DX8000/A960, iniciar `CANCELTRANSACTION` e exibir ao operador NSU, valor e autorização do alvo para digitação no aparelho; em Pix (nos dois), estornar por `pixId`. O desfecho SHALL seguir o mesmo `/result`.

#### Scenario: Estorno Pix sem pixId
- **WHEN** chega estorno de `INSTANT_PAYMENT` sem `pixId`
- **THEN** o app envia `status: error` sem acionar a biblioteca

### Requirement: Pix em processamento no P2
No P2, se a biblioteca devolver Pix "em processamento", o app SHALL consultar a situação periodicamente (até 2 min) antes de enviar o desfecho; esgotado o prazo, SHALL enviar `error` orientando conferência na maquineta.

#### Scenario: Pix confirmado após consulta
- **WHEN** o Pix volta em processamento e a consulta seguinte retorna aprovado
- **THEN** o app envia `approved` com `pixId` e `pixEndToEndId`
