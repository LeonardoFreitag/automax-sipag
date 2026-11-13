import type { SipagPaymentOrder, SipagResultPayload } from '../types/sipagPayment';

/**
 * Regras do contrato para `approved` de PAGAMENTO:
 * - cartão exige `authorizationCode` (vira o cAut da NFC-e no PDV);
 * - Pix exige `pixEndToEndId`.
 * Sem eles o app não pode afirmar aprovação: vira `error` com orientação.
 */
export function applyApprovalGuards(
  order: Pick<SipagPaymentOrder, 'operation' | 'transactionType'>,
  result: SipagResultPayload,
): SipagResultPayload {
  if (result.status !== 'approved' || (order.operation ?? 'payment') !== 'payment') return result;
  const isPix = order.transactionType === 'INSTANT_PAYMENT';
  if (isPix && !result.pixEndToEndId) {
    return {
      ...result,
      status: 'error',
      displayMessage: 'Pix aprovado sem identificador E2E — confira na maquineta',
    };
  }
  if (!isPix && !result.authorizationCode) {
    return {
      ...result,
      status: 'error',
      displayMessage: 'Aprovado sem código de autorização — confira na maquineta',
    };
  }
  return result;
}
