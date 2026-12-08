# Spec Delta

## Purpose

Define o que o operador e o técnico veem e fazem no app instalado na maquineta: configuração, tela de status, reimpressão, logs e a permanência do app ativo.

## ADDED Requirements

### Requirement: Configuração protegida
O app SHALL oferecer uma tela de configuração acessível só com PIN de técnico, com: URL da API (padrão `https://automax.htcode.net`), e-mail e senha do usuário de integração, `terminalId` (texto livre, igual ao configurado no PDV), intervalo de polling (padrão 2 s), provider (automático, `pos7`, `apix990`, `simulado`), modo debug e novo PIN. A tela SHALL ter "Testar conexão", que faz login e mostra o resultado. A senha MUST NOT aparecer em logs.

#### Scenario: Testar conexão contra o simulador
- **WHEN** o técnico informa `http://192.168.0.10:3077` e toca "Testar conexão"
- **THEN** o app faz login e mostra "Conexão OK" ou o erro HTTP/rede

### Requirement: Tela de status
Quando ocioso, o app SHALL mostrar em tela cheia: fase atual (aguardando, cobrando, estornando, enviando resultado, falha de login, maquineta não pronta), `terminalId`, provider/modelo, indicador online/offline, último pedido com valor, tipo e desfecho, e o último erro. Durante uma cobrança SHALL mostrar valor e tipo do pedido.

#### Scenario: Operação em andamento
- **WHEN** um pedido está em cobrança
- **THEN** a tela mostra "Cobrando R$ 159,90 — Crédito 3x (loja)"

#### Scenario: Maquineta não pronta
- **WHEN** falta a permissão "Gerenciar todos os arquivos" num terminal X990
- **THEN** a tela mostra o motivo e um botão que abre a tela de permissão do Android

### Requirement: Reimpressão do último comprovante
A tela de status SHALL ter "Reimprimir último comprovante", que aciona a reimpressão da biblioteca Sipag (cartão ou Pix conforme a última operação) e fica indisponível enquanto houver cobrança em andamento.

#### Scenario: Reimpressão com cobrança em andamento
- **WHEN** há pedido em cobrança
- **THEN** o botão de reimpressão fica desabilitado

### Requirement: Logs locais
O app SHALL manter log local rotativo (no máximo 2000 linhas) com cada pedido (id, externalRef, valor, tipo, operação, status, campos do desfecho), cada chamada HTTP (método, rota, status) e o retorno cru da biblioteca Sipag, sem senha nem token. A tela de status em modo debug SHALL permitir ver, compartilhar, despejar no logcat e limpar o log.

#### Scenario: Log sem segredos
- **WHEN** o login é feito
- **THEN** o log registra `POST /users/sessions 200` sem e-mail, senha ou token

### Requirement: Log espelhado no logcat em modo debug
Com o modo debug ligado, o app SHALL escrever cada linha nova do log (já sem segredos nem dados do portador) também no logcat, para acompanhar uma APK release sem Metro. Com o modo debug desligado, a APK release MUST NOT escrever o log no logcat.

#### Scenario: Acompanhar a APK release pelo logcat
- **WHEN** o modo debug está ligado numa APK release e um pedido é processado
- **THEN** as mesmas linhas gravadas no log local aparecem no logcat (tag `ReactNativeJS`); com o modo debug desligado, a release não escreve o log no logcat

### Requirement: Dados do portador fora do log
O log MUST NOT conter o nome do portador (`cardHolder` e equivalentes) nem a trilha 2 (`track2` e equivalentes), em qualquer nível do retorno cru da biblioteca, e SHALL reduzir o número do cartão aos 4 últimos dígitos. O log SHALL manter resultado, códigos, valor, TID, NSU, RRN, código de autorização e final do cartão.

#### Scenario: Retorno da biblioteca com nome do portador
- **WHEN** a biblioteca devolve um retorno com `cardHolder` preenchido
- **THEN** a linha do log traz `cardHolder` mascarado e mantém `result`, `amount`, `authorizationCode` e `transactionID`

#### Scenario: Nome do portador nas linhas do comprovante
- **WHEN** o retorno traz o nome do portador em `cardHolder` e também numa linha do comprovante
- **THEN** o nome não aparece em nenhum ponto da linha do log (o retorno pode chegar como texto JSON dentro de outro campo), e NSU, RRN, AUT e final do cartão das outras linhas continuam legíveis

#### Scenario: Trilha e número do cartão
- **WHEN** o retorno traz `track2` e o número completo do cartão
- **THEN** o log não traz a trilha e mostra só os 4 últimos dígitos do cartão

### Requirement: App sempre ativo
O app SHALL manter um serviço em primeiro plano com notificação fixa enquanto estiver configurado, SHALL abrir sozinho após o boot do aparelho e SHALL trazer a própria tela para frente antes de acionar a biblioteca Sipag quando estiver em segundo plano.

#### Scenario: Tela apagada ou app fora da frente
- **WHEN** a tela da maquineta apaga ou outro app fica na frente, com o app configurado e ocioso
- **THEN** o app continua consultando a fila no intervalo configurado e, ao chegar um pedido, traz a própria tela para frente e inicia a cobrança — inclusive na APK release, sem Metro

#### Scenario: Maquineta reiniciada
- **WHEN** o aparelho termina o boot
- **THEN** o app abre na tela de status e volta a consultar a fila sem intervenção
