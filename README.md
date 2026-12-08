# AutoMax Sipag POS

App Android que roda **na maquineta SmartPOS Sipag** (Sicoob). Ele busca na automax-api, fila `/sipagPayment`, os pedidos de pagamento e de estorno criados pelo **FrenteDeCaixa do AutoMax** e pelo **Frente do Mettre**. Cada pedido é cobrado pela biblioteca local da Sipag e o resultado volta para a API.

```
PDV (AutoMax/Mettre) ──POST /sipagPayment──► automax-api ◄──GET /pending · PATCH /sent · PATCH /result── este app ──► lib Sipag (POS7 / apix990)
```

- Stack: React Native **0.73.11** com TypeScript e a ponte clássica. Só o acesso às libs da Sipag é nativo, em Kotlin. A versão 0.73 foi escolhida de propósito: é a última que aceita `minSdk` abaixo de 24, e a Sipag pede 23.
- Contrato da API: `prompt-api-sipagPayment.md`, que é a fonte de verdade.
- Specs e decisões: `openspec/` (veja "OpenSpec" abaixo).

## Rodar em desenvolvimento

```bash
npm install
npm test            # 60 testes: mapeamentos, normalização, motor da fila e ponta a ponta HTTP
npm run typecheck
npm start           # Metro
npm run android     # emulador ou maquineta via USB
```

O app pode ser desenvolvido sem a maquineta e sem a API real:

1. Rode o simulador `sipag-sim.js` num PC da rede (`node sipag-sim.js`, porta 3077).
2. No app, abra **Configuração** (PIN padrão `1234`) e preencha: URL `http://<ip-do-pc>:3077`, qualquer e-mail e senha, **Terminal ID** igual ao do PDV (ex.: `CAIXA01`) e **Biblioteca Sipag = Simulado**.
3. Crie pedidos pelo PDV ou pela interface do simulador. No modo Simulado, os centavos do valor decidem o resultado: `,01` recusado, `,02` cancelado, `,03` erro, `,04` aprovado sem autorização (testa a guarda); qualquer outro valor é aprovado.

## Bibliotecas da Sipag

Copie do pacote de integração v.9 para `android/app/libs/` (essa pasta não é versionada):

| Arquivo | Terminais | Módulo nativo |
|---|---|---|
| `api-sipag-release_0.0.11.aar` | Gertec X990 Plus/Pro, Ingenico DX8000, PAX A960 | `SipagApiX990Module` |
| `pos7api-release-v1090005.aar` | Sunmi P2 | `SipagPos7Module` |

Use o `.aar` da pasta `BIBLIOTECA_DE_INTEGRACAO` do pacote v.9. O app de exemplo da Sipag traz em `libs/` um `apix990-release.aar` **antigo**: não use esse.

Os módulos acessam as libs **por reflexão**, então o app compila com ou sem os `.aar`. As assinaturas foram conferidas nos próprios `.aar` (30/11/2026). Na maquineta, **Configuração → Diagnóstico SDK** lista as classes e os métodos encontrados no APK.

O que a lib X990 exige do app:

- **Permissão "Gerenciar todos os arquivos"** (Android 11+). A lib abre o app Sipag por Intent e lê o resultado em `Documents/operation_result.json`. Sem a permissão o app não retira pedidos: a tela de status mostra "Maquineta não está pronta para cobrar" e o botão **Liberar acesso aos arquivos**.
- **App de pagamento Sipag instalado.** Sem ele a cobrança volta como erro na hora.
- Room, Gson e coroutines, já declarados em `android/app/build.gradle` (a lib não os embute).

O que ainda só se confirma no terminal está marcado com `CONFERIR-HOMOLOGACAO` no código:

- Já conferido no X990 Pro (07/12/2026): `result` vem como `"APPROVED"`/`"DENIED"`; `amount` em centavos com 12 dígitos (`"000000001000"`); `time` como `"Dec 7, 2026 11:23:13 AM"`; `mError` é uma lista de objetos (`mErrorDescription` é o texto ao operador); o retorno não traz `idTransactionPartinner`; venda acima de R$ 999,99 vai como `"1234,56"` (sem ponto de milhar) e é aceita.
- Também conferido: `transactionID` é o **TID** do comprovante, não o NSU — NSU, RRN e final do cartão são lidos das linhas de `receiptList`; cancelamento pelo operador vem como `"DENIED"` com `mPOS7ErrorCode -2101` ("Cancelado"); o retorno do estorno traz o valor da venda, mas AUT/TID/NSU/RRN do próprio cancelamento (a venda original só aparece como `RRN ORIGINAL` no comprovante).
- Parcelados conferidos: o retorno traz `installmentType` `"INSTALLMENT_MERCHANT"`/`"INSTALLMENT_ISSUER"` e `installments` com o número de parcelas. Negativa do autorizador pode vir sem `mError` e sem comprovante (`"DENIED"`, `responseCode 91`, `displayMessage` "091 REFAZER TRANSACAO") e vira `declined`.
- Também conferido: cancelamento pelo X de "Apresente o cartão" (`-2101`, vira `canceled`) e venda aprovada de R$ 1.234,56 com estorno (`amount` `"000000123456"`).
- Ainda pendentes no X990: Pix (o estabelecimento de teste não tem chave: volta `-2258` "Chave Pix não cadastrada." e vira `error`), débito e voucher aprovados (os cartões usados foram negados). Lista em `openspec/changes/add-sipag-terminal-app/tasks.md`, 6.0.1.
- P2: o parâmetro que identifica o Pix na consulta (tipo 22) e o conteúdo de `resLabel`. O P2 foi conferido só no PDF e no `.aar`, sem terminal físico.

O provider é escolhido pelo fabricante do aparelho: Sunmi usa POS7; Gertec, Ingenico e PAX usam a API X990. A escolha pode ser forçada na Configuração.

## APK para testar no terminal sem Metro

- **Release assinada** (homologação/produção): configure `AUTOMAX_SIPAG_STORE_FILE`, `AUTOMAX_SIPAG_STORE_PASSWORD`, `AUTOMAX_SIPAG_KEY_ALIAS` e `AUTOMAX_SIPAG_KEY_PASSWORD` em `~/.gradle/gradle.properties` e rode `cd android && ./gradlew assembleRelease`.
- **Release de bancada** (sem o keystore): `./gradlew assembleRelease -PautomaxSipagDebugSigned=true` gera a mesma APK com o JS embutido, assinada com a chave de debug. Serve para testar no terminal pelo Wi‑Fi; nunca entregar.
- Com o **Modo debug** ligado na Configuração, cada linha do log (já sem credenciais nem dados do portador) também vai para o logcat: `adb logcat -v time -s ReactNativeJS`.
- O app consulta a fila também com a tela apagada ou outro app na frente: o serviço em primeiro plano mantém uma tarefa headless para o React Native não pausar os temporizadores.

## Como funciona

1. **Fila.** Com o app ocioso, ele consulta `GET /sipagPayment/pending?terminalId=` a cada 2 s (configurável) e reserva o pedido mais antigo com `PATCH /:id/sent`. Se a API responder 409, outro terminal já pegou o pedido e ele é descartado. O app atende um pedido por vez.
2. **Regra de ouro.** O pedido é gravado no aparelho **antes** de acionar a lib e só é apagado **depois** de o `PATCH /:id/result` ser aceito (2xx ou 409). Em caso de falha de rede, o resultado é reenviado com backoff de 2 s a 30 s até chegar.
3. **Cobrança.** O app vem para a frente, aciona a lib e espera duas coisas: o retorno da lib **e** a volta do app ao primeiro plano, com limite de 15 s. Isso segue a doc da Sipag, porque a resposta pode chegar antes de o app Sipag fechar a tela.
4. **Desfecho.** Um `approved` de cartão sem `authorizationCode`, ou de Pix sem `pixEndToEndId`, é enviado como `error` com orientação ao operador. O motivo é que o PDV usa esses campos como `cAut` da NFC-e. O `panMasked` leva só os 4 últimos dígitos.
5. **Cancelamento pelo caixa.** Se o PDV pedir cancelamento antes de a lib abrir, o app responde `canceled`. Se a lib já estiver aberta, a tela avisa "cancele na maquineta".
6. **Estorno.** No P2, o estorno informa o NSU/RRN do pedido. Na X990, `CANCELTRANSACTION` não aceita referência da venda: a tela mostra valor, NSU, RRN e AUT para o operador **escolher a venda no app Sipag**. O retorno do estorno traz AUT/TID/NSU/RRN do próprio cancelamento; a venda só aparece na linha `RRN ORIGINAL` do comprovante. Por isso o app confere duas coisas: o valor do retorno com o do pedido e, quando o pedido traz `rrn`, o `RRN ORIGINAL` com esse `rrn`. Qualquer divergência vai como `error` ("confira qual venda foi estornada") e não como aprovado. Sem `rrn` no pedido, vale só o valor. Pix é estornado por `pixId` nos dois.
7. **Órfãos.** Se o app morrer com a lib aberta, no reinício ele consulta a última transação da lib. Se o valor for o mesmo e o `idTransactionPartinner` (ou o horário) bater, envia esse resultado. Se não bater, envia `error` com "confira na maquineta". O botão **Resolver operação travada** força essa consulta.

## Operação na maquineta

- **Tela de status:** mostra a fase atual, o pedido em curso, o último resultado, a indicação online/offline, o Terminal ID, o provider e a versão da lib. Tem o botão **Reimprimir último comprovante**.
- **Configuração** (protegida por PIN do técnico): URL da API, usuário de integração (o mesmo `customerId` do PDV), Terminal ID, intervalo de consulta, biblioteca Sipag, modo debug, troca de PIN, **Testar conexão** e **Diagnóstico SDK**.
- **Modo debug:** mostra o log na tela, com as opções **Compartilhar log**, **Logcat** (`adb logcat -s ReactNativeJS`, linhas com `[SIPAGLOG]`) e **Limpar**. O log nunca grava senha, token, e-mail, nome do portador nem trilha do cartão, e do número do cartão fica só o final. (O app Sipag e a lib X990 gravam o retorno cru no logcat do sistema e em `Documents/operation_result.json`; isso está fora do controle deste app.)
- **Sempre ativo:** um serviço em primeiro plano com notificação fixa mantém o app rodando e o app abre sozinho após o boot. No Android 10 ou superior, abrir a tela a partir do segundo plano exige a permissão "Sobrepor a outros apps" (`SYSTEM_ALERT_WINDOW`), concedida pelo TMS ou nas configurações, ou o app definido como lançador do quiosque.

## Problemas comuns

| Sintoma | Verificar |
|---|---|
| "Falha de login" | URL sem barra final, usuário de integração do mesmo `customerId` do PDV, rede e chip. No GPRS, a Sipag precisa liberar `automax.htcode.net`. |
| PDV fica em "aguardando maquineta" | O Terminal ID do app é diferente do configurado no PDV (a comparação diferencia maiúsculas). |
| "Terminal não suportado" | O fabricante não foi reconhecido: escolha a biblioteca na Configuração. |
| `SDK_NOT_INSTALLED` | O `.aar` não está em `android/app/libs/` no build. |
| `SDK_SIGNATURE` | O nome de uma classe ou método não bate com a lib (versão diferente do `.aar`?). Rode o Diagnóstico SDK e compare com `SipagApiX990Module.kt` / `src/providers/pos7.ts`. |
| "Maquineta não está pronta para cobrar" | Falta "Gerenciar todos os arquivos" (X990/DX8000/A960, Android 11+). Toque em **Liberar acesso aos arquivos** e conceda. |
| `SIPAG_APP_MISSING` | O app de pagamento da Sipag não está instalado ou ativado na maquineta. |
| `STORAGE_PERMISSION_DENIED` no resultado | A lib não conseguiu ler `Documents/operation_result.json`: confira a permissão acima. |
| `NO_ACTIVITY` | O app estava em segundo plano sem permissão para vir à frente (veja "Sempre ativo"). |

## Build de homologação (Sipag)

1. Coloque as credenciais do keystore em `~/.gradle/gradle.properties`: `AUTOMAX_SIPAG_STORE_FILE`, `AUTOMAX_SIPAG_STORE_PASSWORD`, `AUTOMAX_SIPAG_KEY_ALIAS` e `AUTOMAX_SIPAG_KEY_PASSWORD`.
2. Incremente o `versionCode` em `android/app/build.gradle`. Cada envio à Sipag precisa de um valor novo.
3. Rode `cd android && ./gradlew assembleRelease`. A APK sai assinada com v1 e v2; confira com `apksigner verify --print-certs`.
4. Renomeie para `automaxsipag_<versão>_<aaMMdd>_release.apk` e envie por link seguro para `Captura.Sipag@sicoob.com.br`, junto com o *Roteiro de Testes - Automações.xlsx* preenchido.

## OpenSpec

O projeto usa [OpenSpec](https://github.com/Fission-AI/OpenSpec), instalado como dependência de desenvolvimento:

```bash
npx openspec list                 # mudanças em andamento
npx openspec show add-sipag-terminal-app
npx openspec validate --strict
npx openspec view                 # painel
```

- `openspec/config.yaml`: contexto do projeto e regras que valem para todos os artefatos.
- `openspec/changes/add-sipag-terminal-app/`: proposta, design, tarefas e as specs `fila-terminal`, `cobranca-sipag` e `operacao-terminal`.
- Mudanças novas: no Claude Code, use `/openspec-propose "<ideia>"` para gerar proposta, specs, design e tarefas; depois `/openspec-apply-change` para implementar e `/openspec-archive-change` ao concluir, o que consolida as specs em `openspec/specs/`.
