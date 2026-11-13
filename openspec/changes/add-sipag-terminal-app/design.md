# Design

## Context

- Contrato da fila: `prompt-api-sipagPayment.md` (rotas do terminal: `GET /pending`, `PATCH /:id/sent`, `PATCH /:id/result`, `GET /:id`). Simulador `sipag-sim.js` reproduz o contrato na porta 3077.
- App irmão `AutoMaxStonePOS` (RN 0.73.11) já resolve sessão JWT, fila persistente e tela de status para a Stone por deeplink. Este app reaproveita a estrutura e o estilo, mas não compartilha código (isolamento Stone × Sipag, como na API).
- A Sipag é integrada por biblioteca local (`.aar`), não por deeplink. A API X990 exige uma `Activity` e responde por arquivo, possivelmente antes de o app de pagamento fechar a tela.
- Os `.aar` e PDFs estão no pacote v.9 (`C:\Projetos\pacoteIntegracao-SIPAG---SICOOB`), fora deste repositório.

## Goals / Non-Goals

**Goals:**
- Toda a regra de negócio em TypeScript testável com Jest, sem terminal.
- Camada nativa fina: só converte JSON ↔ objetos da lib e emite eventos.
- Compilar e rodar no emulador mesmo sem os `.aar` (provider simulado).

**Non-Goals:**
- Impressão própria, NFC, cards de delivery (`mode=detached`), Stone/Cielo neste app.
- Nova arquitetura (TurboModules/Fabric).

## Decisions

1. **RN 0.73.11, ponte clássica, Hermes.** Mesmo do AutoMaxStonePOS; última linha que aceita minSdk < 24 (Sipag pede 23). `targetSdk` fica em 34 (o exemplo Sipag usa 35, mas exigiria AGP 8.6+, fora do suportado pelo RN 0.73); revisar se a Sipag exigir 35 na homologação.
2. **Interface `PaymentProvider` em TS** (`pay`, `refund`, `lastTransaction`, `reprint`) com três implementações: `Pos7Provider`, `ApiX990Provider`, `SimulatedProvider`. A normalização do retorno para `/result` é função pura por provider (`normalizeX990Result`, `normalizePos7Result`) — é o que mais tem teste.
3. **Módulos nativos por Promise + evento.** `startTransaction(json)` resolve quando a lib aceitou; o desfecho chega pelo evento `SipagTransactionResult` com `requestId` e JSON cru. O motor JS só conclui quando tem o evento **e** `AppState === 'active'` (ou 15 s após o evento).
4. **Acesso às libs Sipag por reflexão, sem build condicional.** Os módulos `SipagApiX990Module` e `SipagPos7Module` acham as classes da lib pelo nome simples dentro do pacote (`TransactionInfo`, `TransactionData`, `CreditInfo`; classe com `processTransaction`, `ParamIn`), preenchem propriedades por setter/campo, convertem strings nos enums e implementam os callbacks com `java.lang.reflect.Proxy`. Os `.aar` entram por `fileTree(libs)`. Assim o projeto compila sem o pacote Sipag e um "Diagnóstico SDK" lista as assinaturas reais no terminal. Alternativa descartada: código tipado com source sets condicionais — exigiria acertar pacotes/assinaturas sem acesso ao `.aar` e quebraria o build a cada palpite errado. Os nomes de propriedades ficam em constantes (`PROP_*` no Kotlin da X990; `POS7_FIELDS` no TS do P2).
5. **`SipagHostModule` próprio** em vez de `react-native-background-actions`, `react-native-device-info` e `react-native-boot`: um foreground service mínimo (só mantém o processo e a notificação), `BOOT_COMPLETED` → abre a `MainActivity`, `bringToFront()` e `getDeviceInfo()`. Menos dependências nativas para homologar e nenhuma incompatibilidade com RN 0.73.
6. **AsyncStorage** para config, sessão e pedido pendente (mesmo padrão do Stone). O prompt cita MMKV/EncryptedSharedPreferences; fica como melhoria, pois o aparelho é dedicado e a senha é de um usuário de integração.
7. **Pedido pendente único** (`activeOrder`) com fases `reserved → sdk_started → result_ready`; a fase decide o que fazer no boot (`reserved` sem lib aberta → aborta como `error` ou retoma; `sdk_started` → órfão via `lastTransaction`; `result_ready` → reenvia).
8. **`idTransactionPartinner`** = hash FNV-1a de 31 bits do `id` (uuid) do pedido, guardado no pedido ativo para casar órfãos.

## Risks / Trade-offs

- [Assinaturas exatas das libs não conferidas (pacote fora do repositório)] → reflexão + "Diagnóstico SDK"; pontos a confirmar marcados `CONFERIR-SDK`; tarefa explícita de conferência com o `.aar` e os apps de exemplo.
- [Reflexão quebra com ProGuard/R8 se a lib for ofuscada no app] → `minifyEnabled false` (padrão do projeto); se ligar, adicionar `-keep` para os pacotes da Sipag.
- [Android 10+ bloqueia abrir Activity a partir do segundo plano] → `SYSTEM_ALERT_WINDOW`/`REORDER_TASKS` declaradas; em quiosque o app já está na frente; documentado no README.
- [P2: formato do valor e códigos de status do `ParamOut`] → isolados em `normalizePos7Result`; conferir com o PDF "POS7 - API de Pagamento Android v1.09.5".
- [Kiosque/lock task depende de o app ser device owner] → nesta fase só tela cheia + início no boot; lock task fica para o TMS/App Market.
- [Desfecho aprovado sem `authorizationCode`] → enviado como `error` com orientação (o PDV precisaria do `cAut`); o PDV já trata órfão.

## Migration Plan

Primeira versão; não há migração. Distribuição: APK assinada v1+v2 → homologação Sipag → piloto → App Market (P2) / TMS (X990, DX8000).

## Open Questions

- Qual família chega primeiro aos clientes (P2 ou X990/DX8000)? Define qual módulo nativo é conferido no terminal primeiro; o código já cobre os dois.
