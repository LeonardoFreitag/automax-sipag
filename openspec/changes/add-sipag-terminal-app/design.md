# Design

## Context

- Contrato da fila: `prompt-api-sipagPayment.md` (rotas do terminal: `GET /pending`, `PATCH /:id/sent`, `PATCH /:id/result`, `GET /:id`). Simulador `sipag-sim.js` reproduz o contrato na porta 3077.
- App irmão `AutoMaxStonePOS` (RN 0.73.11) já resolve sessão JWT, fila persistente e tela de status para a Stone por deeplink. Este app reaproveita a estrutura e o estilo, mas não compartilha código (isolamento Stone × Sipag, como na API).
- A Sipag é integrada por biblioteca local (`.aar`), não por deeplink. A API X990 exige uma `Activity` e responde por arquivo, possivelmente antes de o app de pagamento fechar a tela.
- Os `.aar` e PDFs estão no pacote v.9 (`C:\Projetos\pacoteIntegracao-SIPAG---SICOOB`; no Mac, `~/ReactNative/sipag-pacote-v9`), fora deste repositório. As assinaturas foram conferidas com `javap` sobre os `.aar` em 30/11/2026 (resumo em `sdk-sipag-assinaturas-reais.md`, no projeto Claude da integração).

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
4. **Acesso às libs Sipag por reflexão, sem build condicional.** Os módulos `SipagApiX990Module` e `SipagPos7Module` acham as classes pelo nome completo conferido no `.aar` (`printx990.br.apix990.internal.TransactionInfo`, `…domain.dto.TransactionData`, `…domain.dto.CreditInfo`; `ger7.com.br.pos7api.POS7API`), com a busca por nome simples como reserva, convertem strings nos enums e implementam os callbacks com `java.lang.reflect.Proxy`. Na X990 o `TransactionData` é criado pelo construtor completo de 9 parâmetros; no P2 o `ParamIn` é preenchido pelos setters, com os nomes em `POS7_FIELDS` (TS). Os `.aar` entram por `fileTree(libs)`, e o `build.gradle` declara o que a lib X990 usa e não embute (Room, Gson, coroutines). Assim o projeto compila sem o pacote Sipag (os `.aar` não são versionados) e o "Diagnóstico SDK" lista as assinaturas no terminal. Alternativa descartada: código tipado contra a lib — quebraria o build de quem não tem o pacote.
5. **`SipagHostModule` próprio** em vez de `react-native-background-actions`, `react-native-device-info` e `react-native-boot`: um foreground service mínimo (só mantém o processo e a notificação), `BOOT_COMPLETED` → abre a `MainActivity`, `bringToFront()` e `getDeviceInfo()`. Menos dependências nativas para homologar e nenhuma incompatibilidade com RN 0.73.
6. **AsyncStorage** para config, sessão e pedido pendente (mesmo padrão do Stone). O prompt cita MMKV/EncryptedSharedPreferences; fica como melhoria, pois o aparelho é dedicado e a senha é de um usuário de integração.
7. **Pedido pendente único** (`activeOrder`) com fases `reserved → sdk_started → result_ready`; a fase decide o que fazer no boot (`reserved` sem lib aberta → aborta como `error` ou retoma; `sdk_started` → órfão via `lastTransaction`; `result_ready` → reenvia).
8. **`idTransactionPartinner`** = hash FNV-1a de 31 bits do `id` (uuid) do pedido, guardado no pedido ativo para casar órfãos. No P2 o mesmo número vai como `trsId` (texto, até 12 dígitos, único por chamada); cada consulta de Pix acrescenta 2 dígitos de sequência.
9. **Instância única de `TransactionInfo` e ganchos da Activity (X990).** A lib guarda a transação pendente na própria instância enquanto pede permissão e a retoma em `onHostActivityResume`/`onRequestPermissionsResult`. O módulo mantém uma instância única e a `MainActivity` repassa `onResume` e `onRequestPermissionsResult`.
10. **Pré-checagens antes de acionar a lib X990.** Sem "Gerenciar todos os arquivos" (Android 11+) a lib abre as Configurações e nunca chama o callback; sem o app de pagamento ela só mostra um aviso. Nos dois casos o app esperaria 10 min pelo watchdog. Por isso: (a) o provider expõe `checkReady()` e o motor não retira pedidos enquanto faltar a permissão (fase `terminal_not_ready`, com botão para abrir a tela do Android); (b) o módulo nativo recusa na hora quando falta a permissão ou `getSipag()` é falso.
11. **Estorno de cartão na X990 é conferido por valor e por RRN ORIGINAL.** `CANCELTRANSACTION` não aceita referência da venda: o operador escolhe a venda no app Sipag. O retorno do estorno (conferido no X990 Pro em 07/12/2026) traz o `amount` da venda, mas AUT, TID, NSU e RRN do próprio cancelamento; a única ligação com a venda é a linha "RRN ORIGINAL" do comprovante que vem em `receiptList`. Por isso o app mostra valor/NSU/RRN/AUT do alvo e, no retorno aprovado, compara (a) o `amount` com o pedido e (b) o "RRN ORIGINAL" com o `rrn` do pedido, só pelos dígitos. Qualquer divergência vira `error` em vez de `approved` (o PDV mantém a venda como paga e o operador confere). Sem `rrn` no pedido (vendas gravadas antes de o app passar a enviar o RRN, ou API que não copie o campo) ou sem "RRN ORIGINAL" no retorno, vale só o valor. AUT/NSU do retorno nunca entram na comparação. A conferência por RRN depende de a API copiar o `rrn` da venda para o pedido de estorno.
12. **Valor na X990 sem separador de milhar** (`"1234,56"`). A doc só mostra `"10,00"` e a lib repassa a string crua ao app Sipag; sem o ponto de milhar o valor é lido corretamente tanto por quem troca a vírgula por ponto quanto por quem ignora pontuação.

## Risks / Trade-offs

- [Assinaturas conferidas no `.aar`, mas comportamento em tempo de execução só se confirma no terminal] → X990 conferida no X990 Pro em 07/12/2026 (formato de `result`/`amount`/`time`/`mError`, cancelamento pelo operador, `transactionID` = TID, valor acima de R$ 999,99, retorno do estorno); casos ainda não exercitados no terminal estão listados na seção 6 do `tasks.md`. Seguem marcados `CONFERIR-HOMOLOGACAO` no P2: o parâmetro que identifica o Pix na consulta (tipo 22) e o conteúdo de `resLabel`.
- [Estorno de cartão na X990 depende de o operador escolher a venda certa] → dica na tela + conferência de valor e de RRN ORIGINAL no retorno (decisão 11); duas vendas de mesmo valor só continuam indistinguíveis quando o pedido não traz `rrn`.
- [A lib X990 e o app Sipag gravam o retorno cru, com o nome do portador, no logcat do sistema e em `Documents/operation_result.json`] → fora do controle do app; o log do próprio app mascara portador, trilha e número do cartão (spec `operacao-terminal`, "Logs locais").
- [A lib X990 traz `mipmap-anydpi-v26/ic_launcher.xml` próprio] → sobrepunha o ícone do app no Android 8+ (confirmado no APK: `application-icon` resolvia para o XML da lib); os ícones do app passaram a se chamar `ic_automax_launcher`/`ic_automax_launcher_round`, com `tools:replace="android:icon,android:roundIcon"` no manifest.
- [A lib X990 declara `MANAGE_EXTERNAL_STORAGE` e NFC obrigatório no manifest] → irrelevante na distribuição por TMS/loja do fabricante; a permissão precisa ser concedida uma vez por terminal (ou pelo TMS).
- [Reflexão quebra com ProGuard/R8 se a lib for ofuscada no app] → `minifyEnabled false` (padrão do projeto); se ligar, adicionar `-keep` para os pacotes da Sipag.
- [Android 10+ bloqueia abrir Activity a partir do segundo plano] → `SYSTEM_ALERT_WINDOW`/`REORDER_TASKS` declaradas; em quiosque o app já está na frente; documentado no README.
- [P2 conferido só no PDF/`.aar`, sem terminal físico] → nomes e códigos isolados em `src/providers/pos7.ts`; o desfecho vem de `getResponse()` (0 aprovada, 1 negada, 2 cancelada, 3 falha, 4 estado inválido, 5 indisponível, 6 Pix em processamento) e nunca de `getStatus()`, que é o estado do POS7.
- [Kiosque/lock task depende de o app ser device owner] → nesta fase só tela cheia + início no boot; lock task fica para o TMS/App Market.
- [Desfecho aprovado sem `authorizationCode`] → enviado como `error` com orientação (o PDV precisaria do `cAut`); o PDV já trata órfão.

## Migration Plan

Primeira versão; não há migração. Distribuição: APK assinada v1+v2 → homologação Sipag → piloto → App Market (P2) / TMS (X990, DX8000).

## Open Questions

- Qual família chega primeiro aos clientes (P2 ou X990/DX8000)? Define qual módulo nativo é conferido no terminal primeiro; o código já cobre os dois.
