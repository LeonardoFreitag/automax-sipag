# Proposal

## Why

O FrenteDeCaixa do AutoMax e o Frente do Mettre já criam pedidos de pagamento/estorno na fila `/sipagPayment` da automax-api, mas não existe nada na maquineta Sipag para executá-los. Este app fecha o circuito PDV → API → maquineta → API → PDV, condição para a homologação na Sipag (Captura.Sipag@sicoob.com.br).

## What Changes

- Novo app Android "AutoMax Sipag" (React Native 0.73 + TypeScript), instalado na própria SmartPOS Sipag.
- Sessão JWT com o usuário de integração (`POST /users/sessions`, refresh, re-login).
- Laço de fila por `terminalId`: `GET /sipagPayment/pending` → `PATCH /:id/sent` → cobrança → `PATCH /:id/result`, um pedido por vez, com desfecho persistido e reenviado até ser aceito.
- Cobrança pelas bibliotecas oficiais da Sipag por dois módulos nativos Kotlin: `SipagPos7Module` (Sunmi P2, `pos7api`) e `SipagApiX990Module` (X990/DX8000/A960, `apix990`), mais um provider simulado para desenvolvimento sem terminal.
- Estorno (cartão e Pix), tratamento de `cancelRequested`, recuperação de órfãos pela última transação da lib.
- Operação de quiosque: tela de status, configuração protegida por PIN, reimpressão do último comprovante, logs locais, serviço em primeiro plano e início no boot.

## Capabilities

### New Capabilities
- `fila-terminal`: sessão com a automax-api, consumo da fila `sipagPayment` do terminal, entrega garantida do desfecho, `cancelRequested` e recuperação de pedidos órfãos.
- `cobranca-sipag`: tradução de pedido em transação da biblioteca Sipag e do retorno da biblioteca em desfecho da API, para pagamento, estorno e Pix, nas duas famílias de terminal.
- `operacao-terminal`: configuração, tela de status em quiosque, reimpressão, logs e permanência do app em execução na maquineta.

### Modified Capabilities

## Impact

- Código novo neste repositório (`src/`, `android/`). Nenhuma mudança na automax-api nem nos PDVs: o app consome o contrato já publicado em `prompt-api-sipagPayment.md`.
- Dependências: `axios`, `@react-native-async-storage/async-storage`, `react-native-safe-area-context` (mesmas do AutoMaxStonePOS); `.aar` da Sipag em `android/app/libs/` (não versionados aqui; vêm do pacote v.9).
- Homologação Sipag: APK assinada v1+v2, `versionCode` único por envio, roteiro de testes preenchido.
