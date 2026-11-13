/**
 * Provider da API Sipag "apix990" (api-sipag-release_0.0.11.aar):
 * Gertec X990 Plus/Pro, Ingenico DX8000, PAX A960.
 * Mapeamento/normalização são funções puras (testadas em __tests__/apix990.test.ts);
 * a chamada à lib fica no módulo nativo SipagApiX990Module.
 */
import { centsToSipagAmount, formatCentsToBRL, parseSipagAmountToCents } from '../utils/currency';
import type { SipagPaymentOrder, SipagResultPayload, TerminalModel } from '../types/sipagPayment';
import { applyApprovalGuards } from './guards';
import { getNativeModule, runNativeTransaction } from './nativeBridge';
import { last4, looksCanceled, parseLibTime, parseRaw, pickInt, pickString, Raw } from './rawUtils';
import { LastTransaction, MappingError, PaymentProvider, PreparedRequest, RunOutcome } from './types';

export type X990Product = 'CREDITO' | 'DEBITO' | 'VOUCHER' | 'PIX';
export type X990CreditType = 'AVISTA' | 'PARCELADOLOJA' | 'PARCELADOEMISSAOR';
export type X990TypeTransaction = 'TRANSACTION' | 'CANCELTRANSACTION' | 'PIXREVERSE' | 'REPRINTER' | 'REPRINTERPIX';

/** Corpo enviado a SipagApiX990Module.startTransaction — o Kotlin converte strings nos enums da lib. */
export interface X990Request {
  typeTransaction: X990TypeTransaction;
  product?: X990Product;
  amount?: string;
  creditType?: X990CreditType;
  installments?: number;
  idTransactionPartinner: number;
  pixId?: string;
  receipt: true;
}

const PRODUCT_BY_TYPE: Record<SipagPaymentOrder['transactionType'], X990Product> = {
  CREDIT: 'CREDITO',
  DEBIT: 'DEBITO',
  VOUCHER: 'VOUCHER',
  INSTANT_PAYMENT: 'PIX',
};

export function validateInstallments(order: SipagPaymentOrder): {
  creditType: X990CreditType;
  installments: number;
} {
  const type = order.installmentType ?? 'NONE';
  if (order.transactionType !== 'CREDIT' || type === 'NONE') {
    return { creditType: 'AVISTA', installments: 1 };
  }
  const count = order.installmentCount ?? 0;
  if (!Number.isInteger(count) || count < 2 || count > 99) {
    throw new MappingError(`Parcelamento inválido (${type} ${order.installmentCount ?? 'sem parcelas'}) — use 2 a 99`);
  }
  return { creditType: type === 'MERCHANT' ? 'PARCELADOLOJA' : 'PARCELADOEMISSAOR', installments: count };
}

export function validateAmount(order: SipagPaymentOrder): void {
  if (!Number.isInteger(order.amountCents) || order.amountCents <= 0) {
    throw new MappingError(`Valor inválido (${order.amountCents})`);
  }
  if (!PRODUCT_BY_TYPE[order.transactionType]) {
    throw new MappingError(`Tipo de transação desconhecido (${order.transactionType})`);
  }
}

export function buildX990Request(order: SipagPaymentOrder, partnerId: number): X990Request {
  validateAmount(order);
  const operation = order.operation ?? 'payment';
  const product = PRODUCT_BY_TYPE[order.transactionType];

  if (operation === 'cancellation') {
    if (product === 'PIX') {
      if (!order.pixId) throw new MappingError('Estorno Pix sem pixId do pagamento original');
      return {
        typeTransaction: 'PIXREVERSE',
        product,
        pixId: order.pixId,
        idTransactionPartinner: partnerId,
        receipt: true,
      };
    }
    // CANCELTRANSACTION não recebe referência da venda: o app Sipag pede NSU/data/valor no aparelho.
    return {
      typeTransaction: 'CANCELTRANSACTION',
      product,
      amount: centsToSipagAmount(order.amountCents),
      idTransactionPartinner: partnerId,
      receipt: true,
    };
  }

  const { creditType, installments } = validateInstallments(order);
  return {
    typeTransaction: 'TRANSACTION',
    product,
    amount: centsToSipagAmount(order.amountCents),
    creditType: product === 'CREDITO' ? creditType : undefined,
    installments: product === 'CREDITO' ? installments : undefined,
    idTransactionPartinner: partnerId,
    receipt: true,
  };
}

/** Texto para o operador digitar no app Sipag durante o CANCELTRANSACTION. */
export function refundOperatorHint(order: SipagPaymentOrder): string {
  const parts = [`Valor ${formatCentsToBRL(order.amountCents)}`];
  if (order.nsu) parts.push(`NSU ${order.nsu}`);
  if (order.authorizationCode) parts.push(`AUT ${order.authorizationCode}`);
  return `Estorno: informe na maquineta — ${parts.join(' · ')}`;
}

function isApproved(raw: Raw): boolean | undefined {
  const r = pickString(raw, ['result', 'status', 'transactionResult']);
  if (r === undefined) return undefined;
  const v = r.toUpperCase();
  if (v === '1' || v === 'APPROVED' || v === 'APROVADA' || v === 'APROVADO' || v === 'TRUE') return true;
  if (v === '0' || v === 'DENIED' || v === 'NEGADA' || v === 'NEGADO' || v === 'FALSE') return false;
  return undefined;
}

/**
 * JSON `resultData` da lib → corpo do PATCH /result.
 * CONFERIR-SDK: como a lib sinaliza "cancelado pelo operador" (hoje inferido por
 * mError/displayMessage contendo "cancel"/"tempo esgotado").
 */
export function normalizeX990Result(
  rawInput: unknown,
  order: SipagPaymentOrder,
  terminalModel: TerminalModel,
): SipagResultPayload {
  const raw = parseRaw(rawInput);
  const mError = pickString(raw, ['mError', 'error', 'errorMessage']);
  const displayMessage = pickString(raw, ['displayMessage', 'message', 'msg']);
  const responseCode = pickString(raw, ['responseCode', 'codResposta']);
  const approved = isApproved(raw);

  const base: SipagResultPayload = {
    status: 'error',
    responseCode,
    displayMessage: displayMessage ?? mError,
    merchantId: pickString(raw, ['merchantID', 'merchantId']),
    terminalModel,
  };

  if (approved === true && !mError) {
    const result: SipagResultPayload = {
      ...base,
      status: 'approved',
      authorizationCode: pickString(raw, ['authorizationCode', 'authCode', 'autorizacao']),
      nsu: pickString(raw, ['transactionID', 'transactionId', 'nsu']),
      brand: pickString(raw, ['brand', 'bandeira']),
      panMasked: last4(pickString(raw, ['maskedPan', 'pan', 'cardNumber'])),
      installmentCount: pickInt(raw, ['installments', 'parcelas']),
      pixId: pickString(raw, ['pixId']),
      pixEndToEndId: pickString(raw, ['PixEnd2EndId', 'pixEnd2EndId', 'pixEndToEndId', 'endToEndId']),
    };
    if ((result.installmentCount ?? 0) < 2) delete result.installmentCount;
    return applyApprovalGuards(order, result);
  }

  if (looksCanceled(mError, displayMessage)) {
    return { ...base, status: 'canceled', displayMessage: displayMessage ?? mError ?? 'Cancelado na maquineta' };
  }
  if (mError) {
    return { ...base, status: 'error', displayMessage: mError };
  }
  if (approved === false) {
    return { ...base, status: 'declined', displayMessage: displayMessage ?? 'Transação negada' };
  }
  return { ...base, status: 'error', displayMessage: displayMessage ?? 'Retorno da Sipag não reconhecido' };
}

export function x990LastTransaction(
  rawInput: unknown,
  terminalModel: TerminalModel,
  order?: SipagPaymentOrder,
): LastTransaction | null {
  const raw = parseRaw(rawInput);
  if (Object.keys(raw).length === 0) return null;
  const fakeOrder: SipagPaymentOrder = order ?? {
    id: '',
    terminalId: '',
    amountCents: 0,
    transactionType: pickString(raw, ['product'])?.toUpperCase() === 'PIX' ? 'INSTANT_PAYMENT' : 'CREDIT',
    status: 'sent_to_terminal',
  };
  return {
    result: normalizeX990Result(raw, fakeOrder, terminalModel),
    amountCents: parseSipagAmountToCents(pickString(raw, ['amount', 'valor'])),
    partnerId: pickInt(raw, ['idTransactionPartinner', 'idTransactionPartner', 'partnerId']),
    time: parseLibTime(pickString(raw, ['time', 'dateTime', 'date'])),
    raw: typeof rawInput === 'string' ? rawInput : JSON.stringify(raw),
  };
}

export function createApiX990Provider(terminalModel: TerminalModel): PaymentProvider {
  const native = () => getNativeModule('SipagApiX990');
  return {
    id: 'apix990',
    terminalModel,
    label: `Sipag API X990 (${terminalModel})`,
    prepare(order, partnerId): PreparedRequest {
      const nativeReq = buildX990Request(order, partnerId);
      const isRefund = (order.operation ?? 'payment') === 'cancellation';
      return {
        kind: isRefund ? 'refund' : 'payment',
        order,
        partnerId,
        native: nativeReq as unknown as Record<string, unknown>,
        operatorHint: nativeReq.typeTransaction === 'CANCELTRANSACTION' ? refundOperatorHint(order) : undefined,
      };
    },
    async run(request, signal): Promise<RunOutcome> {
      const outcome = await runNativeTransaction('SipagApiX990', request.native, signal);
      if (outcome.kind === 'no_response') return outcome;
      return {
        kind: 'result',
        raw: outcome.raw,
        result: normalizeX990Result(outcome.raw, request.order, terminalModel),
      };
    },
    async lastTransaction() {
      const raw = await native().getLastTransaction();
      return raw ? x990LastTransaction(raw, terminalModel) : null;
    },
    async reprint(kind) {
      await runNativeTransaction(
        'SipagApiX990',
        { typeTransaction: kind === 'pix' ? 'REPRINTERPIX' : 'REPRINTER', idTransactionPartinner: 1, receipt: true },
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
