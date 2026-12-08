# Tasks

## 1. Base do projeto

- [x] 1.1 Criar projeto RN 0.73.11 `AutoMaxSipagPOS` (pacote `br.com.housetech.automax.sipag`), só Android — verificar: `npm run typecheck` passa
- [x] 1.2 Inicializar OpenSpec com contexto do projeto em `openspec/config.yaml` — verificar: `npx openspec validate add-sipag-terminal-app` passa
- [x] 1.3 Tema, tipos do contrato `sipagPayment`, utilitários (centavos ↔ BRL, hash do parceiro) — verificar: testes de `currency` e `partnerId`

## 2. Fila e sessão (fila-terminal)

- [x] 2.1 Cliente HTTP com interceptor 401 → refresh → login, coalescendo renovações — verificar: teste de `httpClient` contra simulador local
- [x] 2.2 API `sipagPayment` do lado do terminal (`pending`, `sent`, `result`, `get`) — verificar: teste de contrato com o mock do simulador
- [x] 2.3 Armazenamento do pedido ativo e da config — verificar: teste de persistência
- [x] 2.4 Motor de fila: polling, reserva, um por vez, envio do `/result` com backoff, `cancelRequested`, boot/órfãos — verificar: testes do motor com provider simulado

## 3. Cobrança (cobranca-sipag)

- [x] 3.1 Interface `PaymentProvider` e seleção por fabricante/modelo — verificar: teste de `selectProvider`
- [x] 3.2 Mapeamento pedido → X990 e → POS7 — verificar: testes de mapeamento
- [x] 3.3 Normalização X990 → `/result` e POS7 → `/result`, incluindo guardas de `authorizationCode`/`pixEndToEndId` e 4 últimos do PAN — verificar: testes de normalização
- [x] 3.4 `SimulatedProvider` para emulador — verificar: fluxo completo no motor de testes
- [x] 3.5 Espera do retorno + volta ao primeiro plano (com limite de 15 s) — verificar: teste do `waitForForeground`

## 4. Nativo (Kotlin)

- [x] 4.1 `SipagHostModule`: device info, bringToFront, foreground service (`KeepAliveService`), `BootReceiver`, diagnóstico — verificar: código escrito
- [x] 4.2 `SdkReflect` + `SipagApiX990Module` (reflexão sobre `api-sipag-release_0.0.11.aar`) — verificar: código escrito
- [x] 4.3 `SipagPos7Module` genérico (ParamIn por mapa, ParamOut serializado) — verificar: código escrito
- [x] 4.4 Compilar o Android (máquina com Android SDK), com e sem os `.aar` em `android/app/libs/` — verificar: `cd android && ./gradlew assembleDebug` e app abre no emulador com provider Simulado
- [x] 4.5 Conferir as assinaturas da API X990 no `api-sipag-release_0.0.11.aar` (pacote v.9) e ajustar o módulo: nomes completos das classes, `TransactionData` pelo construtor de 9 parâmetros, `CreditInfo(String, Int)`, `readLastOperationResultJson(Context)` (JsonObject do Gson), instância única de `TransactionInfo` + ganchos `onResume`/`onRequestPermissionsResult` na `MainActivity` — verificar: `javap` do `.aar` × `SipagApiX990Module.kt`
- [x] 4.6 Conferir no PDF POS7 e no `pos7api-release-v1090005.aar` os nomes de `POS7_FIELDS`, os códigos de tipo/produto/parcelamento/resposta e o valor em centavos — verificar: `pos7.test.ts`
- [x] 4.7 Gradle e manifest para a lib X990: `fileTree(libs)`, Room/Gson/coroutines, `MANAGE_EXTERNAL_STORAGE`, `<queries>` do Intent `ACAO_ESPECIFICA`, `tools:replace="android:allowBackup"` — verificar: código escrito (build na tarefa 4.4)
- [x] 4.8 Pré-requisitos da X990: `checkReady()` no provider, fase `terminal_not_ready` no motor, botão "Liberar acesso aos arquivos", recusa imediata sem permissão ou sem o app Sipag — verificar: teste do motor em `engine.test.ts`
- [x] 4.9 Estorno de cartão na X990 sem produto/valor e com conferência do valor no retorno; valor sem separador de milhar; à vista `CreditInfo(AVISTA, 0)`; `mError` em lista, `integrationError` e texto puro — verificar: `apix990.test.ts`
- [x] 4.10 Copiar os dois `.aar` do pacote v.9 para `android/app/libs/` (não versionados) — verificar: arquivos na pasta

## 5. Operação (operacao-terminal)

- [x] 5.1 Tela de status, configuração com PIN e "Testar conexão", reimpressão — verificar: render no Jest e uso no emulador
- [x] 5.2 Log rotativo sem segredos, com compartilhar/logcat/limpar — verificar: teste de `appLog`

## 6. Validação em terminal (requer maquineta Sipag)

- [x] 6.0 X990 (requer maquineta): conceder "Gerenciar todos os arquivos", rodar "Diagnóstico SDK" e fechar os pontos `CONFERIR-HOMOLOGACAO` — crédito à vista aprovado; venda acima de R$ 999,99; cancelamento pelo operador no app Sipag; estorno de cartão (JSON de retorno: tem `amount`? de quem são `transactionID`/`authorizationCode`?); `transactionID` × NSU do comprovante; ícone do app — verificar: log do app com o JSON cru de cada caso
  - 30/11/2026, X990 Pro (Verifone, Android 10/API 29, app Sipag 11.11.1-L1420E): instalado; READ/WRITE_EXTERNAL_STORAGE concedidas (API 29 não tem "Gerenciar todos os arquivos"); Diagnóstico SDK OK (90 classes X990, assinaturas batem); ícone corrigido (`ic_automax_launcher`). **Bloqueio:** o app Sipag do terminal não está inicializado — ao receber `ACAO_ESPECIFICA` abre "Configurar → Digite a senha do técnico" e não grava `Documents/operation_result.json`. As 4 cobranças ficam pendentes até a Sipag ativar o terminal.
  - 07/12/2026: terminal parametrizado (rede 0180); integração ponta a ponta OK. Confirmado: formato do retorno (`result` "APPROVED"/"DENIED", `amount` 12 dígitos em centavos, `time` "Dec 7, 2026 5:30:09 PM", `mError` lista de objetos, sem `idTransactionPartinner`) e venda acima de R$ 999,99 ("1234,56" → tela "R$ 1234,56", retorno "000000123456"). Normalização ajustada (negada → `declined`). **Pendente:** aprovação — cartão real é negado (-2110) mesmo com código de autorização do host; precisa de cartão de teste da Sipag —, cancelamento pelo operador e estorno.
  - 07/12/2026 (tarde): crédito à vista **aprovado** (R$ 12,00, AUT 294892, NSU 717844, RRN 417199900171, TID 201poiv8nmkr), **cancelamento pelo operador** (DENIED + `mPOS7ErrorCode -2101`) e **estorno aprovado** (AUT 590394, NSU 717846, `RRN ORIGINAL 417199900171`). Respostas: o retorno do estorno tem `amount`; `transactionID`/`authorizationCode` são do próprio cancelamento; `transactionID` é o TID, não o NSU (NSU/RRN/final do cartão passam a ser lidos do comprovante). Regra de ouro confirmada no terminal: resultado aprovado com rede fora foi reenviado ao voltar. Resta: decidir a conferência do estorno (hoje só por valor; o retorno permite conferir por `RRN ORIGINAL`) e a arte do ícone.
  - 07/12/2026 (noite), app com a conferência por RRN: venda R$ 12,00 aprovada (NSU 717848, RRN 730499900184, final do cartão lido do comprovante) → 1º estorno **negado pelo autorizador** (`DENIED`, `responseCode 91` "REFAZER TRANSACAO", `mError [null]`, sem comprovante → `declined`) → 2º estorno **aprovado** com `RRN ORIGINAL 730499900184` igual ao `rrn` do pedido → `approved`. Mais quatro estornos conferidos por RRN (duas vendas à vista de R$ 13,00, parcelado loja e parcelado emissor). **Parcelado loja** e **parcelado emissor** (R$ 30,00 em 2x) aprovados: retorno traz `installmentType` "INSTALLMENT_MERCHANT"/"INSTALLMENT_ISSUER" e `installments 2`; normalização sem ajuste. Em três estornos a USB caiu na impressão e o `/result` foi reenviado 2 s depois. O caminho "RRN diferente → `error`" está coberto só por teste unitário (não foi provocado no terminal). JSON cru de cada caso no log de homologação (fora do repositório, tem dados de cartão).
- [ ] 6.0.1 X990, casos ainda não feitos no terminal (requer maquineta e os meios de pagamento) — verificar: JSON cru de cada caso no log de homologação e normalização ajustada se o formato surpreender
  - Rodada de 07/12/2026 (18:44–18:50), sem mudança de comportamento no app; cada formato novo virou fixture e teste.
  - [ ] Pix aprovado (conferir nomes dos campos do identificador Pix e do E2E, `authorizationCode`, `amount`, comprovante), estorno Pix (PIXREVERSE com `pixId`), Pix não pago e QR expirado. **Bloqueado:** o estabelecimento de teste não tem chave Pix — a venda volta na hora, sem QR: `DENIED`, `mPOS7ErrorCode -2258` "Chave Pix não cadastrada." → `error` com essa mensagem. Formato do pedido validado (`product PIX`, `amount "1,00"`); depende de a Sipag cadastrar a chave Pix no terminal
  - [ ] Débito aprovado + estorno. **Formato do pedido validado, aprovação pendente:** dois cartões de débito negados — `responseCode 12` "TRANS INVALIDA" (`mError [null]`) e `-2110` "Transação negada, tente novamente." —, ambos `product "DEBIT"`, mesmo formato do crédito → `declined`. Precisa de cartão de débito de teste da Sipag
  - [ ] Voucher (não tentado: sem cartão alimentação/refeição)
  - [x] Cancelamento pelo X da tela "Apresente o cartão": `DENIED` + `-2101` "Cancelado", com `amount`, `time`, `product` e campos de cartão vazios → `canceled`
  - [x] Venda aprovada acima de R$ 999,99 estornada em seguida: R$ 1.234,56 aprovada por aproximação com senha (`amount "000000123456"`, comprovante "R$  1.234,56"); estorno aprovado com `RRN ORIGINAL` igual ao `rrn` do pedido e mesmo `amount`. A mesma venda pelo chip foi negada (`-2110`, com `authorizationCode` preenchido no retorno negado)
  - [x] Retorno com `cardHolder` preenchido: a linha `SDK_IN` do log do app saiu com `cardHolder: ***` e sem o nome (a lib da Sipag continua gravando o nome no logcat do sistema)
  - [ ] Estorno escolhendo outra venda de mesmo valor no app Sipag → `error` "em outra venda" (hoje só em teste unitário)
- [ ] 6.1 Ponta a ponta com `sipag-sim` + PDV AutoMax no terminal de testes (rede 0180) — verificar: matriz do `simulador-sipagPayment.md`
  - 08/12/2026, primeiro circuito real: PDV AutoMax (FrenteDeCaixa) → automax-api em produção → app no X990 pelo Wi‑Fi, APK release com o JS embutido (assinada com a chave de debug: `./gradlew assembleRelease -PautomaxSipagDebugSigned=true`), sem Metro, sem cabo e sem fila local. Crédito por aproximação, Terminal ID CAIXA01.
    - [x] Venda à vista: pedido retirado, `/sent` 200, retorno da lib, `/result` 200 com `authorizationCode`, `nsu`, `rrn` e `panMasked`
    - [x] Cancelamento pelo operador na maquineta → `canceled`, `/result` 200
    - [x] Cancelamento pelo PDV antes de a maquineta pegar o pedido (Wi‑Fi do terminal desligado): o pedido não chegou ao terminal
    - [x] Cancelamento pelo PDV com a tela da Sipag aberta: a API recusa e o **PDV** mostra "O pedido já está na maquineta. Cancele pelo botão voltar/cancelar do próprio aparelho"; `cancelRequested` não chega ao app (diferença em relação à fila local, que marcava o pedido); cancelado no aparelho → `canceled`
    - [x] PDV fechado com a cobrança na maquineta: `/result` `approved` entregue (200)
    - [x] Queda de rede na cobrança: Sipag devolve `-2140` "Sem conexão celular. Tente novamente." → `error`; `/result` falhou 4 vezes (2, 4, 8, 16 s) e foi entregue sozinho quando o Wi‑Fi voltou
    - [x] Parcelado loja (duas vendas em 2x): `installmentType MERCHANT` e `installmentCount 2` da API → `PARCELADOLOJA`; `/result` 200 com `installmentCount 2`
    - [ ] Estorno pelo PDV (à vista e parcelado): o FrenteDeCaixa e o Mettre ainda não têm a função de estorno; a conferência por `rrn` copiado pela API real segue sem prova de ponta a ponta
    - [ ] Venda e estorno pelo Frente do Mettre no mesmo Terminal ID
    - Parcelado emissor: nenhum dos dois PDVs oferece; fora do escopo por enquanto
    - Defeitos achados e corrigidos na rodada: o laço da fila parava com a tela apagada/app em segundo plano na APK release (tarefa headless no serviço de primeiro plano); login que responde 5xx passa a ser repetido (não ocorreu nenhuma vez: 1 login, 0 respostas 5xx, 0 respostas 401)
    - Vendas aprovadas que ficaram sem estorno no cartão de teste: R$ 76,64 (NSU 717878), R$ 76,64 (NSU 717880), R$ 91,25 em 2x (NSU 717882) e R$ 112,04 em 2x (NSU 717884)
- [ ] 6.2 Preencher `Roteiro de Testes - Automações.xlsx` e gerar APK release v1+v2 `automaxsipag_<versão>_<aaMMdd>_release.apk` — verificar: planilha completa e `apksigner verify --print-certs`

## Workflow follow-up

- Após a homologação Sipag, `openspec archive add-sipag-terminal-app` para consolidar as specs em `openspec/specs/`.
