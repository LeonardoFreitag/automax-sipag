/**
 * Provider da POS7 API (pos7api-release-v1090005.aar) — Sunmi P2.
 *
 * O módulo nativo SipagPos7Module é genérico: recebe um mapa
 * { propriedade: valor } e aplica cada item no `ParamIn` por reflexão
 * (setter `setX` ou campo `x`); devolve o `ParamOut` serializado com todos
 * os getters. Assim os nomes reais dos campos ficam AQUI, num só lugar.
 *
 * CONFERIR-SDK (PDF "POS7 - API de Pagamento Android v1.09.5"): nomes das
 * propriedades em POS7_FIELDS, códigos de POS7_TRS_TYPE / POS7_PRODUCT /
 * POS7_INST_MODE / POS7_STATUS e se o valor vai em centavos. Use
 * "Diagnóstico SDK" na Configuração para listar os métodos reais do ParamIn/ParamOut.
 */
import { parseSipagAmountToCents } from '../utils/currency';
import type { SipagPaymentOrder, SipagResultPayload, TerminalModel } from '../types/sipagPayment';
import { applyApprovalGuards } from './guards';
import { validateAmount, validateInstallments } from './apix990';
import { getNativeModule, runNativeTransaction } from './nativeBridge';
import { last4, looksCanceled, parseLibTime, parseRaw, pick, pickInt, pickString, Raw } from './rawUtils';
import { LastTransaction, MappingError, PaymentProvider, PreparedRequest, RunOutcome } from './types';

export const POS7_FIELDS = {
  trsType: 'trsType',
  amount: 'trsAmount',
  product: 'trsProduct',
  instMode: 'instMode',
  instNum: 'instNum',
  partnerId: 'trsId',
  refundId: 'refundId',
  refundPixId: 'refundPixId',
  printReceipt: 'printReceipt',
} as const;

export const POS7_TRS_TYPE = { SALE: 1, REFUND: 2, PIX_SALE: 21, PIX_QUERY: 22, PIX_REFUND: 23, REPRINT: 30 } as const;
export const POS7_PRODUCT = { CREDIT: 1, DEBIT: 2, VOUCHER: 3, INSTANT_PAYMENT: 4 } as const;
export const POS7_INST_MODE = { AVISTA: 0, PARCELADOLOJA: 1, PARCELADOEMISSAOR: 2 } as const;
/** Códigos de status do ParamOut. 6 = Pix em processamento (citado na doc). */
export const POS7_STATUS = { APPROVED: [0], PIX_PROCESSING: [6], CANCELED: [] as number[] } as const;

export function buildPos7Request(order: SipagPaymentOrder, partnerId: number): Record<string, unknown> {
  validateAmount(order);
  const f = POS7_FIELDS;
  const operation = order.operation ?? 'payment';
  const isPix = order.transactionType === 'INSTANT_PAYMENT';

  if (operation === 'cancellation') {
    if (isPix) {
      if (!order.pixId) throw new MappingError('Estorno Pix sem pixId do pagamento original');
      return {
        [f.trsType]: POS7_TRS_TYPE.PIX_REFUND,
        [f.refundPixId]: order.pixId,
        [f.partnerId]: partnerId,
        [f.printReceipt]: true,
      };
    }
    const refundId = order.nsu || order.rrn;
    if (!refundId) throw new MappingError('Estorno sem NSU/RRN do pagamento original');
    return {
      [f.trsType]: POS7_TRS_TYPE.REFUND,
      [f.amount]: order.amountCents,
      [f.refundId]: refundId,
      [f.partnerId]: partnerId,
      [f.printReceipt]: true,
    };
  }

  if (isPix) {
    return {
      [f.trsType]: POS7_TRS_TYPE.PIX_SALE,
      [f.amount]: order.amountCents,
      [f.partnerId]: partnerId,
      [f.printReceipt]: true,
    };
  }

  const { creditType, installments } = validateInstallments(order);
  return {
    [f.trsType]: POS7_TRS_TYPE.SALE,
    [f.amount]: order.amountCents,
    [f.product]: POS7_PRODUCT[order.transactionType],
    [f.instMode]: POS7_INST_MODE[creditType],
    [f.instNum]: installments,
    [f.partnerId]: partnerId,
    [f.printReceipt]: true,
  };
}

function statusCode(raw: Raw): number | undefined {
  return pickInt(raw, ['resStatus', 'trsStatus', 'status', 'resultCode', 'resCode', 'result']);
}

export function isPos7PixProcessing(rawInput: unknown): boolean {
  const code = statusCode(parseRaw(rawInput));
  return code !== undefined && (POS7_STATUS.PIX_PROCESSING as readonly number[]).includes(code);
}

/** ParamOut (serializado pelo módulo nativo) → corpo do PATCH /result. */
export function normalizePos7Result(
  rawInput: unknown,
  order: SipagPaymentOrder,
  terminalModel: TerminalModel,
): SipagResultPayload {
  const raw = parseRaw(rawInput);
  const code = statusCode(raw);
  const approvedFlag = pick(raw, ['approved', 'isApproved']);
  const message = pickString(raw, ['resMessage', 'message', 'displayMessage', 'resText']);
  const nativeError = pickString(raw, ['nativeError', 'exception']);

  const base: SipagResultPayload = {
    status: 'error',
    responseCode:
      pickString(raw, ['resResponseCode', 'responseCode', 'resCode']) ??
      (code !== undefined ? String(code) : undefined),
    displayMessage: message ?? nativeError,
    merchantId: pickString(raw, ['resMerchantId', 'merchantId', 'merchantID']),
    terminalModel,
  };

  const approved =
    approvedFlag === true ||
    String(approvedFlag).toLowerCase() === 'true' ||
    (code !== undefined && (POS7_STATUS.APPROVED as readonly number[]).includes(code));

  if (nativeError) return { ...base, status: 'error', displayMessage: nativeError };

  if (approved) {
    const result: SipagResultPayload = {
      ...base,
      status: 'approved',
      authorizationCode: pickString(raw, ['resAuthorization', 'authorization', 'authorizationCode']),
      nsu: pickString(raw, ['resStan', 'stan', 'nsu']),
      rrn: pickString(raw, ['resRrn', 'rrn']),
      brand: pickString(raw, ['resBrandName', 'resBrand', 'brandName', 'brand']),
      panMasked: last4(pickString(raw, ['resMaskedPan', 'resPan', 'maskedPan', 'pan'])),
      cardholderName: pickString(raw, ['resCardholderName', 'cardholderName']),
      installmentCount: pickInt(raw, ['resInstNum', 'instNum', 'installments']),
      pixId: pickString(raw, ['resPixId', 'pixId']),
      pixEndToEndId: pickString(raw, ['resPixEndToEndId', 'pixEndToEndId']),
    };
    if ((result.installmentCount ?? 0) < 2) delete result.installmentCount;
    return applyApprovalGuards(order, result);
  }
  if ((code !== undefined && (POS7_STATUS.CANCELED as readonly number[]).includes(code)) || looksCanceled(message)) {
    return { ...base, status: 'canceled', displayMessage: message ?? 'Cancelado na maquineta' };
  }
  if (code !== undefined) {
    return { ...base, status: 'declined', displayMessage: message ?? `Transação negada (${code})` };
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
    while (Date.now() < deadline && !signal.aborted) {
      await sleep(PIX_QUERY_INTERVAL_MS);
      const query = await runNativeTransaction(
        'SipagPos7',
        {
          [POS7_FIELDS.trsType]: POS7_TRS_TYPE.PIX_QUERY,
          [POS7_FIELDS.refundPixId]: pixId,
          [POS7_FIELDS.partnerId]: request.partnerId,
        },
        signal,
      );
      if (query.kind === 'no_response') return query;
      lastRaw = query.raw;
      if (!isPos7PixProcessing(lastRaw)) {
        return { kind: 'result', raw: lastRaw, result: normalizePos7Result(lastRaw, request.order, terminalModel) };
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
        result: normalizePos7Result(outcome.raw, request.order, terminalModel),
      };
    },
    async lastTransaction(): Promise<LastTransaction | null> {
      const rawStr = await native().getLastTransaction();
      if (!rawStr) return null;
      const raw = parseRaw(rawStr);
      const product = pickInt(raw, ['trsProduct', 'resProduct']);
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
        partnerId: pickInt(raw, ['trsId', 'resTrsId', 'partnerId']),
        time: parseLibTime(pick(raw, ['resDateTime', 'dateTime', 'resDate', 'time'])),
        raw: rawStr,
      };
    },
    async reprint() {
      await runNativeTransaction(
        'SipagPos7',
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
