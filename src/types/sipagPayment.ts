/**
 * Contrato da fila `/sipagPayment` da automax-api — lado do terminal.
 * Fonte de verdade: prompt-api-sipagPayment.md. Não inventar campos aqui.
 */
export type TransactionType = 'DEBIT' | 'CREDIT' | 'VOUCHER' | 'INSTANT_PAYMENT';
export type InstallmentType = 'NONE' | 'MERCHANT' | 'ISSUER';
export type Operation = 'payment' | 'cancellation';

export type OrderStatus = 'pending' | 'sent_to_terminal' | 'approved' | 'declined' | 'canceled' | 'error' | 'expired';

export type FinalStatus = 'approved' | 'declined' | 'canceled' | 'error';

export type TerminalModel = 'P2' | 'X990' | 'X990PRO' | 'DX8000' | 'A960' | 'SIMULADO' | 'DESCONHECIDO';

/** Pedido como devolvido por GET /sipagPayment/pending e GET /sipagPayment/:id. */
export interface SipagPaymentOrder {
  id: string;
  terminalId: string;
  externalRef?: string | null;
  operation?: Operation;
  targetPaymentId?: string | null;
  amountCents: number;
  transactionType: TransactionType;
  installmentType?: InstallmentType | null;
  installmentCount?: number | null;
  status: OrderStatus;
  cancelRequested?: boolean;
  expiresAt?: string;
  createdAt?: string;
  /** Em `cancellation`: copiados do pedido alvo pela API (o app não consulta o alvo). */
  nsu?: string | null;
  rrn?: string | null;
  pixId?: string | null;
  authorizationCode?: string | null;
}

/** Corpo de PATCH /sipagPayment/:id/result. */
export interface SipagResultPayload {
  status: FinalStatus;
  authorizationCode?: string;
  nsu?: string;
  rrn?: string;
  brand?: string;
  panMasked?: string;
  cardholderName?: string;
  entryMode?: string;
  installmentCount?: number;
  pixId?: string;
  pixEndToEndId?: string;
  merchantId?: string;
  responseCode?: string;
  displayMessage?: string;
  terminalModel?: string;
}

export const RESULT_FIELDS: (keyof SipagResultPayload)[] = [
  'status',
  'authorizationCode',
  'nsu',
  'rrn',
  'brand',
  'panMasked',
  'cardholderName',
  'entryMode',
  'installmentCount',
  'pixId',
  'pixEndToEndId',
  'merchantId',
  'responseCode',
  'displayMessage',
  'terminalModel',
];
