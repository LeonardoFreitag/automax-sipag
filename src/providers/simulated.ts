/**
 * Provider simulado — emulador/bancada sem maquineta. Não fala com nenhuma lib:
 * espera alguns segundos e devolve um desfecho plausível.
 * Centavos finais decidem o resultado (para exercitar o PDV):
 *   ,01 → recusado · ,02 → cancelado na maquineta · ,03 → erro · ,04 → aprovado SEM autorização (guarda)
 *   qualquer outro → aprovado.
 */
import type { SipagPaymentOrder, SipagResultPayload } from '../types/sipagPayment';
import { applyApprovalGuards } from './guards';
import { buildX990Request, refundOperatorHint } from './apix990';
import { PaymentProvider, PreparedRequest, RunOutcome } from './types';

const digits = (n: number) => String(Math.floor(Math.random() * 10 ** n)).padStart(n, '0');
const BRANDS = ['MASTERCARD', 'VISA', 'ELO'];

let lastSimulated: { result: SipagResultPayload; amountCents: number; partnerId: number; time: number } | null = null;

export function simulateOutcome(order: SipagPaymentOrder): SipagResultPayload {
  const ending = order.amountCents % 100;
  const base: SipagResultPayload = { status: 'approved', terminalModel: 'SIMULADO', merchantId: '000000000180' };
  if (ending === 1)
    return { ...base, status: 'declined', responseCode: '51', displayMessage: 'SALDO INSUFICIENTE (simulado)' };
  if (ending === 2) return { ...base, status: 'canceled', displayMessage: 'Cancelado pelo operador (simulado)' };
  if (ending === 3) return { ...base, status: 'error', displayMessage: 'Falha de comunicação (simulado)' };

  if (order.transactionType === 'INSTANT_PAYMENT') {
    return applyApprovalGuards(order, {
      ...base,
      pixId: `QACLLD${digits(12)}${digits(12)}`,
      pixEndToEndId: ending === 4 ? undefined : `E02038232${digits(12)}${digits(10)}`,
      nsu: '',
    });
  }
  const parcelas =
    order.installmentType && order.installmentType !== 'NONE' ? order.installmentCount ?? undefined : undefined;
  return applyApprovalGuards(order, {
    ...base,
    authorizationCode: ending === 4 ? undefined : digits(6),
    nsu: digits(6),
    rrn: digits(12),
    brand: BRANDS[Math.floor(Math.random() * BRANDS.length)],
    panMasked: digits(4),
    installmentCount: parcelas,
  });
}

export function createSimulatedProvider(delayMs = 3000): PaymentProvider {
  return {
    id: 'simulado',
    terminalModel: 'SIMULADO',
    label: 'Simulado (sem maquineta)',
    prepare(order, partnerId): PreparedRequest {
      // Reaproveita as validações da X990 para o simulado se comportar igual.
      const req = buildX990Request(order, partnerId);
      return {
        kind: (order.operation ?? 'payment') === 'cancellation' ? 'refund' : 'payment',
        order,
        partnerId,
        native: req as unknown as Record<string, unknown>,
        operatorHint: req.typeTransaction === 'CANCELTRANSACTION' ? refundOperatorHint(order) : undefined,
      };
    },
    run(request, signal): Promise<RunOutcome> {
      return new Promise(resolve => {
        const timer = setTimeout(() => {
          const result = simulateOutcome(request.order);
          lastSimulated = {
            result,
            amountCents: request.order.amountCents,
            partnerId: request.partnerId,
            time: Date.now(),
          };
          resolve({ kind: 'result', result, raw: JSON.stringify({ simulated: true, ...result }) });
        }, delayMs);
        signal.addEventListener('abort', () => {
          clearTimeout(timer);
          resolve({ kind: 'no_response', reason: 'Espera interrompida pelo operador' });
        });
      });
    },
    async lastTransaction() {
      return lastSimulated ? { ...lastSimulated, raw: JSON.stringify(lastSimulated.result) } : null;
    },
    async reprint() {
      /* nada a imprimir */
    },
    async sdkVersion() {
      return 'simulado';
    },
  };
}
