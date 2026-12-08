# Spec Delta

## Purpose

Define como o app conversa com a fila `/sipagPayment` da automax-api: autenticação, retirada de pedidos do terminal, garantia de entrega do desfecho, cancelamento pedido pelo PDV e recuperação após queda do app.

## ADDED Requirements

### Requirement: Sessão com a automax-api
O app SHALL autenticar com `POST /users/sessions` usando o e-mail/senha configurados e enviar `Authorization: Bearer <token>` em todas as rotas `/sipagPayment`. Ao receber 401, o app SHALL tentar `POST /users/sessions/refreshToken` uma única vez e, se falhar, refazer o login. Renovações concorrentes MUST ser coalescidas numa só.

#### Scenario: Token expirado durante o polling
- **WHEN** `GET /sipagPayment/pending` responde 401
- **THEN** o app renova o token e repete a mesma requisição uma vez, sem perder o ciclo

#### Scenario: Credenciais inválidas
- **WHEN** o login responde 401/400
- **THEN** o app mostra "Falha de login" com o detalhe do servidor e não consulta a fila até nova configuração ou novo ciclo

#### Scenario: Login responde 5xx (falha passageira da API)
- **WHEN** `POST /users/sessions` responde 5xx — por exemplo o 500 que a API devolve quando o mesmo usuário faz dois logins no mesmo segundo (PDV e maquineta usam o mesmo usuário)
- **THEN** o app repete o login até 3 vezes no total, esperando mais de 1 s entre as tentativas, registra cada repetição no log e só mostra "Falha de login" se todas falharem; nesse caso tenta de novo no ciclo seguinte

### Requirement: Retirada de pedidos do terminal
Enquanto ocioso, o app SHALL consultar `GET /sipagPayment/pending?terminalId=<terminalId configurado>` no intervalo configurado (padrão 2 s), escolher o pedido `pending` mais antigo e reservá-lo com `PATCH /sipagPayment/:id/sent` informando `terminalModel` antes de iniciar a cobrança. O app MUST processar um pedido por vez e MUST NOT consultar a fila enquanto existir pedido local sem desfecho entregue.

#### Scenario: Outro terminal pegou o pedido
- **WHEN** `PATCH /:id/sent` responde 409
- **THEN** o app descarta o pedido sem cobrar e volta a consultar a fila

#### Scenario: Fila vazia
- **WHEN** a lista retornada não contém pedido `pending`
- **THEN** o app permanece em "Aguardando venda no caixa"

### Requirement: Entrega garantida do desfecho
O app SHALL persistir localmente o pedido reservado antes de acionar a biblioteca Sipag e persistir o desfecho assim que ele existir. O app SHALL enviar `PATCH /sipagPayment/:id/result` com `status` ∈ `approved|declined|canceled|error` e os campos do desfecho, repetindo com backoff exponencial (2 s a 30 s) até receber 2xx ou 409. O registro local MUST ser apagado somente após 2xx ou 409, e sobreviver a reinício do app ou do aparelho.

#### Scenario: Sem rede ao concluir a cobrança
- **WHEN** a cobrança é aprovada e o `PATCH /result` falha por rede
- **THEN** o app mostra "Sem conexão — resultado será reenviado" e reenvia o mesmo desfecho até a API aceitar

#### Scenario: Desfecho já gravado
- **WHEN** `PATCH /result` responde 409
- **THEN** o app considera o desfecho entregue, apaga o registro local e registra o 409 no log

### Requirement: Cancelamento pedido pelo PDV
Durante uma cobrança, o app SHALL reler `GET /sipagPayment/:id` a cada ~3 s. Se `cancelRequested` for verdadeiro e a biblioteca Sipag ainda não tiver sido acionada, o app SHALL abortar e enviar `status: canceled`. Se a biblioteca já estiver aberta, o app SHALL apenas avisar o operador que o cancelamento deve ser feito no aparelho.

#### Scenario: ESC no PDV com a tela da Sipag aberta
- **WHEN** o PDV pede cancelamento após o app ter acionado a biblioteca
- **THEN** o app mantém a cobrança e exibe o aviso "Cancelamento solicitado pelo caixa — cancele na maquineta"

### Requirement: Recuperação de pedido órfão
Ao iniciar, se existir pedido local reservado sem desfecho, o app SHALL consultar a última transação efetivada na biblioteca Sipag. Se ela corresponder ao pedido (mesmo valor e mesmo identificador de parceiro, ou horário posterior à reserva), o app SHALL enviar o desfecho dela; caso contrário SHALL enviar `status: error` com `displayMessage` explicando que o resultado não pôde ser confirmado e deve ser conferido na maquineta.

#### Scenario: App morreu com a tela da Sipag aberta e a venda foi aprovada
- **WHEN** o app reinicia com pedido reservado e a última transação da lib tem o mesmo valor e identificador do pedido
- **THEN** o app envia `approved` com os dados dessa transação

#### Scenario: Última transação não corresponde
- **WHEN** a última transação da lib é de outro valor ou anterior à reserva
- **THEN** o app envia `error` com `displayMessage` "Resultado não confirmado — confira na maquineta"
