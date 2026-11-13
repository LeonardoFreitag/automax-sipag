import { api, httpStatusOf } from './httpClient';
import type { SipagPaymentOrder, SipagResultPayload } from '../types/sipagPayment';

/** GET /sipagPayment/pending?terminalId= — pedidos `pending` do terminal, mais antigo primeiro. */
export async function fetchPendingOrders(terminalId: string): Promise<SipagPaymentOrder[]> {
  const response = await api.get<SipagPaymentOrder[]>('/sipagPayment/pending', { params: { terminalId } });
  return Array.isArray(response.data) ? response.data : [];
}

/** GET /sipagPayment/:id — usado para reler `cancelRequested`. */
export async function fetchOrder(id: string): Promise<SipagPaymentOrder> {
  const response = await api.get<SipagPaymentOrder>(`/sipagPayment/${encodeURIComponent(id)}`);
  return response.data;
}

export type MarkSentResult = { ok: true; order?: SipagPaymentOrder } | { ok: false; conflict: true };

/** PATCH /sipagPayment/:id/sent — compare-and-set na API; 409 = outro terminal pegou / já não está pending. */
export async function markSent(id: string, terminalModel: string): Promise<MarkSentResult> {
  try {
    const response = await api.patch<SipagPaymentOrder>(`/sipagPayment/${encodeURIComponent(id)}/sent`, {
      terminalModel,
    });
    return { ok: true, order: response.data };
  } catch (error) {
    if (httpStatusOf(error) === 409) return { ok: false, conflict: true };
    throw error;
  }
}

export type SendResultOutcome = 'accepted' | 'conflict';

/** PATCH /sipagPayment/:id/result — 2xx ou 409 encerram o pedido localmente; o resto é reenviado. */
export async function sendResult(id: string, payload: SipagResultPayload): Promise<SendResultOutcome> {
  try {
    await api.patch(`/sipagPayment/${encodeURIComponent(id)}/result`, cleanPayload(payload));
    return 'accepted';
  } catch (error) {
    if (httpStatusOf(error) === 409) return 'conflict';
    throw error;
  }
}

/** Remove vazios e `installmentCount` < 1 (a API rejeita; à vista não manda o campo). */
export function cleanPayload(payload: SipagResultPayload): SipagResultPayload {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload)) {
    if (v === undefined || v === null || v === '') continue;
    if (k === 'installmentCount' && (typeof v !== 'number' || v < 1)) continue;
    out[k] = v;
  }
  return out as unknown as SipagResultPayload;
}
