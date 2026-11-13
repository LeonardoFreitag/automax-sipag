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
- [ ] 4.4 Compilar o Android sem os `.aar` (máquina com Android SDK) — verificar: `cd android && ./gradlew assembleDebug` e app abre no emulador com provider Simulado
- [ ] 4.5 Copiar os `.aar` do pacote v.9 para `android/app/libs/`, rodar "Diagnóstico SDK" no terminal e ajustar `PROP_*` (X990) — verificar: crédito à vista aprovado no terminal de testes 0180 (requer pacote Sipag e maquineta)
- [ ] 4.6 Conferir no PDF POS7 os nomes de `POS7_FIELDS`, os códigos `POS7_TRS_TYPE/PRODUCT/INST_MODE/STATUS` e o valor em centavos (requer pacote Sipag) — verificar: testes de `pos7.test.ts` ajustados e débito aprovado num P2

## 5. Operação (operacao-terminal)

- [x] 5.1 Tela de status, configuração com PIN e "Testar conexão", reimpressão — verificar: render no Jest e uso no emulador
- [x] 5.2 Log rotativo sem segredos, com compartilhar/logcat/limpar — verificar: teste de `appLog`

## 6. Validação em terminal (requer maquineta Sipag)

- [ ] 6.1 Ponta a ponta com `sipag-sim` + PDV AutoMax no terminal de testes (rede 0180) — verificar: matriz do `simulador-sipagPayment.md`
- [ ] 6.2 Preencher `Roteiro de Testes - Automações.xlsx` e gerar APK release v1+v2 `automaxsipag_<versão>_<aaMMdd>_release.apk` — verificar: planilha completa e `apksigner verify --print-certs`

## Workflow follow-up

- Após a homologação Sipag, `openspec archive add-sipag-terminal-app` para consolidar as specs em `openspec/specs/`.
