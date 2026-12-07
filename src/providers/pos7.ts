/**
 * Provider da POS7 API (pos7api-release-v1090005.aar, API 1.09.0005) — Sunmi P2.
 *
 * O módulo nativo SipagPos7Module é genérico: recebe um mapa
 * { propriedade: valor } e aplica cada item no `ParamIn` pelo setter
 * (`trsType` → `setTrsType`); devolve o `ParamOut` serializado pelos getters
 * (`getResponse` → `response`, `getResStan` → `resStan`…). Assim os nomes
 * reais dos campos ficam AQUI, num só lugar.
 *
 * Nomes e códigos conferidos com o .aar e o PDF "POS7 - API de Pagamento
 * Android v1.09.5" em 30/11/2026. Ainda NÃO validado num P2 físico
 * (CONFERIR-HOMOLOGACAO): parâmetro que identifica o Pix na consulta (tipo 22)
 * e o conteúdo de `resLabel` (bandeira/produto).
 */
import { parseSipagAmountToCents } from '../utils/currency';
import type { SipagPaymentOrder, SipagResultPayload, TerminalModel } from '../types/sipagPayment';
import { applyApprovalGuards } from './guards';
import { validateAmount, validateInstallments } from './apix990';
import { getNativeModule, runNativeTransaction } from './nativeBridge';
import { last4, looksCanceled, parseLibTime, parseRaw, pick, pickInt, pickString, Raw } from './rawUtils';
import { LastTransaction, MappingError, PaymentProvider, PreparedRequest, RunOutcome } from './types';

/** Propriedades do ParamIn (setters `setTrsXxx`). */
export const POS7_FIELDS = {
  trsType: 'trsType',
  /** String n..9, em centavos. */
  amount: 'trsAmount',
  /** Produtos permitidos (somáveis). */
  product: 'trsProduct',
  instMode: 'trsInstMode',
  instNum: 'trsInstallments',
  /** String numérica (até 12 dígitos), única por chamada; volta em `resId`. */
  partnerId: 'trsId',
  /** NSU, STAN ou RRN da venda original. */
  refundId: 'trsRefundId',
  refundPixId: 'trsRefundPixId',
  printReceipt: 'trsReceipt',
} as const;

export const POS7_TRS_TYPE = { SALE: 1, REFUND: 2, REPRINT: 18, PIX_REFUND: 21, PIX_QUERY: 22 } as const;
export const POS7_PRODUCT = { CREDIT: 1, DEBIT: 2, VOUCHER: 4, INSTANT_PAYMENT: 8 } as const;
/** Só é enviado no parcelado; à vista vai `trsInstallments = 1` sem modo. */
export const POS7_INST_MODE = { PARCELADOLOJA: 1, PARCELADOEMISSAOR: 2 } as const;
/** `ParamOut.getResponse()`. */
export const POS7_RESPONSE = {
  APPROVED: 0,
  DECLINED: 1,
  CANCELED: 2,
  FAILED: 3,
  INVALID_STATE: 4,
  UNAVAILABLE: 5,
  PIX_PROCESSING: 6,
} as const;

/** `trsId` da cobrança: o identificador do parceiro como string numérica (até 10 dígitos). */
export function pos7TrsId(partnerId: number, sequence = 0): string {
  // A POS7 recusa `trsId` repetido: cada consulta Pix usa o id da cobrança + 2 dígitos (12 no total).
  return sequence > 0 ? `${partnerId}${String(sequence % 100).padStart(2, '0')}` : String(partnerId);
}

export function buildPos7Request(order: SipagPaymentOrder, partnerId: number): Record<string, unknown> {
  validateAmount(order);
  const f = POS7_FIELDS;
  const operation = order.operation ?? 'payment';
  const isPix = order.transactionType === 'INSTANT_PAYMENT';
  const trsId = pos7TrsId(partnerId);

  if (operation === 'cancellation') {
    if (isPix) {
      if (!order.pixId) throw new MappingError('Estorno Pix sem pixId do pagamento original');
      return {
        [f.trsType]: POS7_TRS_TYPE.PIX_REFUND,
        [f.refundPixId]: order.pixId,
        [f.partnerId]: trsId,
        [f.printReceipt]: true,
      };
    }
    const refundId = order.nsu || order.rrn;
    if (!refundId) throw new MappingError('Estorno sem NSU/RRN do pagamento original');
    return {
      [f.trsType]: POS7_TRS_TYPE.REFUND,
      [f.amount]: String(order.amountCents),
      [f.refundId]: refundId,
      [f.partnerId]: trsId,
      [f.printReceipt]: true,
    };
  }

  if (isPix) {
    return {
      [f.trsType]: POS7_TRS_TYPE.SALE,
      [f.product]: POS7_PRODUCT.INSTANT_PAYMENT,
      [f.amount]: String(order.amountCents),
      [f.partnerId]: trsId,
      [f.printReceipt]: true,
    };
  }

  const { creditType, installments } = validateInstallments(order);
  const request: Record<string, unknown> = {
    [f.trsType]: POS7_TRS_TYPE.SALE,
    [f.amount]: String(order.amountCents),
    [f.product]: POS7_PRODUCT[order.transactionType],
    [f.instNum]: installments,
    [f.partnerId]: trsId,
    [f.printReceipt]: true,
  };
  if (creditType !== 'AVISTA') request[f.instMode] = POS7_INST_MODE[creditType];
  return request;
}

/** `getResponse()` do ParamOut. Não usar `status`: esse é o estado do POS7 (0 = pronto), não o desfecho. */
function responseCode(raw: Raw): number | undefined {
  return pickInt(raw, ['response', 'resResponse']);
}

export function isPos7PixProcessing(rawInput: unknown): boolean {
  return responseCode(parseRaw(rawInput)) === POS7_RESPONSE.PIX_PROCESSING;
}

/** ParamOut (serializado pelo módulo nativo) → corpo do PATCH /result. */
export function normalizePos7Result(
  rawInput: unknown,
  order: SipagPaymentOrder,
  terminalModel: TerminalModel,
  expectedTrsId?: string,
): SipagResultPayload {
  const raw = parseRaw(rawInput);
  const code = responseCode(raw);
  const message = pickString(raw, ['resDisplay', 'displayMessage', 'message']);
  const nativeError = pickString(raw, ['nativeError', 'mError', 'exception']);
  const errorCode = pickInt(raw, ['resErrorCode']);

  const base: SipagResultPayload = {
    status: 'error',
    responseCode: errorCode ? String(errorCode) : code !== undefined ? String(code) : undefined,
    displayMessage: message ?? nativeError,
    merchantId: pickString(raw, ['merchantId', 'merchantID']),
    terminalModel,
  };

  if (nativeError) return { ...base, status: 'error', displayMessage: nativeError };

  // Doc POS7: se `resId` não for o `trsId` enviado, a resposta é de outra transação e deve ser descartada.
  const resId = pickString(raw, ['resId']);
  if (expectedTrsId && resId && resId !== expectedTrsId) {
    return {
      ...base,
      status: 'error',
      displayMessage: 'Resposta da maquineta não corresponde a este pedido — confira na maquineta',
    };
  }

  if (code === POS7_RESPONSE.APPROVED) {
    const result: SipagResultPayload = {
      ...base,
      status: 'approved',
      authorizationCode: pickString(raw, ['resAuthorization', 'authorizationCode']),
      nsu: pickString(raw, ['resStan', 'stan', 'nsu']),
      rrn: pickString(raw, ['resRrn', 'rrn']),
      brand: pickString(raw, ['resLabel', 'resPrefName', 'brand']),
      panMasked: last4(pickString(raw, ['pan', 'maskedPan'])),
      cardholderName: pickString(raw, ['resCardholder', 'cardholderName']),
      installmentCount: pickInt(raw, ['resInstallments', 'installments']),
      pixId: pickString(raw, ['resPixId', 'pixId']),
      pixEndToEndId: pickString(raw, ['resPixEndToEndId', 'pixEndToEndId']),
    };
    if ((result.installmentCount ?? 0) < 2) delete result.installmentCount;
    return applyApprovalGuards(order, result);
  }
  if (code === POS7_RESPONSE.CANCELED) {
    return { ...base, status: 'canceled', displayMessage: message ?? 'Cancelado na maquineta' };
  }
  if (code === POS7_RESPONSE.DECLINED) {
    return looksCanceled(message)
      ? { ...base, status: 'canceled', displayMessage: message }
      : { ...base, status: 'declined', displayMessage: message ?? 'Transação negada' };
  }
  if (code === POS7_RESPONSE.PIX_PROCESSING) {
    return { ...base, status: 'error', displayMessage: 'Pix ainda em processamento — confira na maquineta' };
  }
  if (code === POS7_RESPONSE.INVALID_STATE) {
    return {
      ...base,
      status: 'error',
      displayMessage: message ?? 'App Sipag (POS7) não está pronto para transacionar',
    };
  }
  if (code !== undefined) {
    return { ...base, status: 'error', displayMessage: message ?? `Falha na transação (${code})` };
  }
  return { ...base, status: 'error', displayMessage: message ?? 'Retorno da POS7 não reconhecido' };
}

const PIX_QUERY_INTERVAL_MS = 5000;
const PIX_QUERY_LIMIT_MS = 120000;

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

export function createPos7Provider(terminalModel: TerminalModel): PaymentProvider {
  const native = () => getNativeModule('SipagPos7');

  async function resolvePixProcessing(
    request: PreparedRequest,
    firstRaw: string,
    signal: AbortSignal,
  ): Promise<RunOutcome> {
    const pixId = pickString(parseRaw(firstRaw), ['resPixId', 'pixId']);
    const deadline = Date.now() + PIX_QUERY_LIMIT_MS;
    let lastRaw = firstRaw;
    let sequence = 0;
    while (Date.now() < deadline && !signal.aborted) {
      await sleep(PIX_QUERY_INTERVAL_MS);
      sequence += 1;
      const trsId = pos7TrsId(request.partnerId, sequence);
      // CONFERIR-HOMOLOGACAO: a doc não diz qual parâmetro identifica o Pix na consulta (tipo 22).
      const queryRequest: Record<string, unknown> = {
        [POS7_FIELDS.trsType]: POS7_TRS_TYPE.PIX_QUERY,
        [POS7_FIELDS.partnerId]: trsId,
      };
      if (pixId) queryRequest[POS7_FIELDS.refundPixId] = pixId;
      const query = await runNativeTransaction('SipagPos7', queryRequest, signal);
      if (query.kind === 'no_response') return query;
      lastRaw = query.raw;
      if (!isPos7PixProcessing(lastRaw)) {
        return {
          kind: 'result',
          raw: lastRaw,
          result: normalizePos7Result(lastRaw, request.order, terminalModel, trsId),
        };
      }
    }
    return {
      kind: 'result',
      raw: lastRaw,
      result: {
        status: 'error',
        pixId,
        displayMessage: 'Pix ainda em processamento — confira na maquineta',
        terminalModel,
      },
    };
  }

  return {
    id: 'pos7',
    terminalModel,
    label: `Sipag POS7 (${terminalModel})`,
    prepare(order, partnerId): PreparedRequest {
      return {
        kind: (order.operation ?? 'payment') === 'cancellation' ? 'refund' : 'payment',
        order,
        partnerId,
        native: buildPos7Request(order, partnerId),
      };
    },
    async run(request, signal) {
      const outcome = await runNativeTransaction('SipagPos7', request.native, signal);
      if (outcome.kind === 'no_response') return outcome;
      if (request.order.transactionType === 'INSTANT_PAYMENT' && isPos7PixProcessing(outcome.raw)) {
        return resolvePixProcessing(request, outcome.raw, signal);
      }
      return {
        kind: 'result',
        raw: outcome.raw,
        result: normalizePos7Result(outcome.raw, request.order, terminalModel, pos7TrsId(request.partnerId)),
      };
    },
    async lastTransaction(): Promise<LastTransaction | null> {
      const rawStr = await native().getLastTransaction();
      if (!rawStr) return null;
      const raw = parseRaw(rawStr);
      const product = pickInt(raw, ['resProduct', 'trsProduct']);
      const fakeOrder: SipagPaymentOrder = {
        id: '',
        terminalId: '',
        amountCents: 0,
        transactionType:
          pickString(raw, ['resPixId', 'pixId']) || product === POS7_PRODUCT.INSTANT_PAYMENT
            ? 'INSTANT_PAYMENT'
            : 'CREDIT',
        status: 'sent_to_terminal',
      };
      return {
        result: normalizePos7Result(raw, fakeOrder, terminalModel),
        amountCents: parseSipagAmountToCents(pick(raw, ['resAmount', 'trsAmount', 'amount'])),
        partnerId: pickInt(raw, ['resId', 'trsId']),
        time: parseLibTime(pick(raw, ['resTime', 'time'])),
        raw: rawStr,
      };
    },
    async reprint() {
      await runNativeTransaction(
        'SipagPos7',
        // Sem `trsId`: reimprime a última transação aprovada.
        { [POS7_FIELDS.trsType]: POS7_TRS_TYPE.REPRINT },
        new AbortController().signal,
      );
    },
    async sdkVersion() {
      try {
        return (await native().getLibVersion()) ?? null;
      } catch {
        return null;
      }
    },
  };
}
