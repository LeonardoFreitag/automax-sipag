import type { SipagPaymentOrder, SipagResultPayload } from './sipagPayment';

/**
 * Fase do pedido ativo — decide o que fazer se o app reiniciar no meio:
 * - `reserved`: PATCH /sent feito (ou tentado), lib Sipag ainda não acionada.
 * - `sdk_started`: lib acionada; se o app morrer aqui, o pedido é órfão
 *   e precisa da última transação da lib para fechar.
 * - `result_ready`: desfecho conhecido; falta só entregá-lo à API.
 */
export type ActiveOrderPhase = 'reserved' | 'sdk_started' | 'result_ready';

export interface ActiveOrder {
  order: SipagPaymentOrder;
  phase: ActiveOrderPhase;
  /** Identificador numérico enviado à lib (idTransactionPartinner), derivado de order.id. */
  partnerId: number;
  providerId: string;
  terminalModel: string;
  reservedAt: number;
  sdkStartedAt?: number;
  result?: SipagResultPayload;
  /** JSON cru devolvido pela lib — só para log/diagnóstico. */
  rawSdkResponse?: string;
}

/** Último desfecho entregue, para a tela de status e para a reimpressão. */
export interface LastOutcome {
  orderId: string;
  externalRef?: string | null;
  operation: string;
  amountCents: number;
  transactionType: string;
  installmentType?: string | null;
  installmentCount?: number | null;
  status: string;
  displayMessage?: string;
  finishedAt: number;
}
