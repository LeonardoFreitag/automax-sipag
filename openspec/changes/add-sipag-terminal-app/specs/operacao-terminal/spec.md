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
Quando ocioso, o app SHALL mostrar em tela cheia: fase atual (aguardando, cobrando, estornando, enviando resultado, falha de login), `terminalId`, provider/modelo, indicador online/offline, último pedido com valor, tipo e desfecho, e o último erro. Durante uma cobrança SHALL mostrar valor e tipo do pedido.

#### Scenario: Operação em andamento
- **WHEN** um pedido está em cobrança
- **THEN** a tela mostra "Cobrando R$ 159,90 — Crédito 3x (loja)"

### Requirement: Reimpressão do último comprovante
A tela de status SHALL ter "Reimprimir último comprovante", que aciona a reimpressão da biblioteca Sipag (cartão ou Pix conforme a última operação) e fica indisponível enquanto houver cobrança em andamento.

#### Scenario: Reimpressão com cobrança em andamento
- **WHEN** há pedido em cobrança
- **THEN** o botão de reimpressão fica desabilitado

### Requirement: Logs locais
O app SHALL manter log local rotativo (no máximo 2000 linhas) com cada pedido (id, externalRef, valor, tipo, operação, status, campos do desfecho) e cada chamada HTTP (método, rota, status), sem senha nem token. A tela de status em modo debug SHALL permitir ver, compartilhar, despejar no logcat e limpar o log.

#### Scenario: Log sem segredos
- **WHEN** o login é feito
- **THEN** o log registra `POST /users/sessions 200` sem e-mail, senha ou token

### Requirement: App sempre ativo
O app SHALL manter um serviço em primeiro plano com notificação fixa enquanto estiver configurado, SHALL abrir sozinho após o boot do aparelho e SHALL trazer a própria tela para frente antes de acionar a biblioteca Sipag quando estiver em segundo plano.

#### Scenario: Maquineta reiniciada
- **WHEN** o aparelho termina o boot
- **THEN** o app abre na tela de status e volta a consultar a fila sem intervenção
