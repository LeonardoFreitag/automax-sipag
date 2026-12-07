/**
 * Provider da API Sipag "apix990" (api-sipag-release_0.0.11.aar):
 * Gertec X990 Plus/Pro, Ingenico DX8000, PAX A960.
 * Mapeamento/normalização são funções puras (testadas em __tests__/apix990.test.ts);
 * a chamada à lib fica no módulo nativo SipagApiX990Module.
 *
 * Conferido com o .aar e o PDF "Integração X990 Plus e Pro DX8000 A960 SIPAG 2.0"
 * (rev. 0.0.11) em 30/11/2026:
 * - TransactionData(IdTransactionPartinner, product, amount "10,00", creditType:
 *   CreditInfo(type: String, installments), typeTransaction, pixId, pixReprinter,
 *   packageName, receipt);
 * - à vista = CreditInfo("AVISTA", 0); cancelamento de cartão e estorno Pix vão
 *   SEM product/amount; o cancelamento de cartão não aceita referência da venda
 *   (o operador escolhe a venda no app Sipag);
 * - retorno em JSON: result, transactionID, merchantID, product, authorizationCode,
 *   amount, installments, time, maskedPan, displayMessage, responseCode, mError
 *   (lista), pixId, PixEnd2EndId, brand; falhas de integração vêm como
 *   { integrationError, message }.
 * Conferido no X990 Pro (07/12/2026): `result` vem como "APPROVED"/"DENIED",
 * `amount` em centavos com 12 dígitos ("000000001000"), `time` como
 * "Dec 7, 2026 11:23:13 AM", `product` em inglês ("CREDIT") e o retorno NÃO traz
 * `idTransactionPartinner` (órfãos casam por valor + horário).
 * `transactionID` é o TID do comprovante; NSU, RRN e final do cartão só vêm nas
 * linhas de `receiptList` (ver x990ReceiptFields). Aprovada traz `mError: [null]`.
 */
import { SipagHost } from '../native/SipagHost';
import { centsToSipagAmount, formatCentsToBRL, parseSipagAmountToCents } from '../utils/currency';
import type { SipagPaymentOrder, SipagResultPayload, TerminalModel } from '../types/sipagPayment';
import { applyApprovalGuards } from './guards';
import { getNativeModule, runNativeTransaction } from './nativeBridge';
import { last4, looksCanceled, parseLibTime, parseRaw, pick, pickInt, pickString, pickText, Raw } from './rawUtils';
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
  /** Só na reimpressão/consulta Pix (REPRINTERPIX). */
  pixReprinter?: boolean;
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
        pixId: order.pixId,
        idTransactionPartinner: partnerId,
        receipt: true,
      };
    }
    // CANCELTRANSACTION não recebe referência da venda (nem product/amount): o
    // operador escolhe a venda no app Sipag. O retorno é conferido em verifyX990Refund.
    return {
      typeTransaction: 'CANCELTRANSACTION',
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
    // Doc Sipag: à vista = CreditInfo(AVISTA, 0).
    installments: product === 'CREDITO' ? (creditType === 'AVISTA' ? 0 : installments) : undefined,
    idTransactionPartinner: partnerId,
    receipt: true,
  };
}

/** Venda que o operador deve escolher no app Sipag durante o CANCELTRANSACTION. */
export function refundOperatorHint(order: SipagPaymentOrder): string {
  const parts = [`Valor ${formatCentsToBRL(order.amountCents)}`];
  if (order.nsu) parts.push(`NSU ${order.nsu}`);
  if (order.rrn) parts.push(`RRN ${order.rrn}`);
  if (order.authorizationCode) parts.push(`AUT ${order.authorizationCode}`);
  return `Estorno: no app Sipag, escolha esta venda — ${parts.join(' · ')}`;
}

/**
 * O valor devolvido pela lib corresponde a `amountCents`? No terminal o `amount`
 * vem em centavos com zeros à esquerda ("000000001000" = R$ 10,00): esse formato
 * só é aceito como centavos. Um inteiro sem zeros à esquerda ("1000") continua
 * aceito como centavos ou como reais, porque a doc não fixa o formato.
 */
export function sipagAmountMatches(value: unknown, amountCents: number): boolean | undefined {
  const parsed = parseSipagAmountToCents(value);
  if (parsed === undefined) return undefined;
  if (parsed === amountCents) return true;
  if (typeof value === 'number') return Number.isInteger(value) && parsed * 100 === amountCents;
  const text = String(value).trim();
  const zeroPadded = /^0\d+$/.test(text);
  return /^\d+$/.test(text) && !zeroPadded && parsed * 100 === amountCents;
}

/** Só os dígitos, sem zeros à esquerda — para comparar RRNs vindos de fontes diferentes. */
function rrnDigits(value: string | null | undefined): string {
  return (value ?? '').replace(/\D/g, '').replace(/^0+/, '');
}

/**
 * Estorno de cartão na X990: quem escolhe a venda é o operador, dentro do app
 * Sipag, e o retorno (conferido no X990 Pro em 07/12/2026) traz `amount` da venda
 * mas `authorizationCode`, `transactionID` (TID), NSU e RRN do PRÓPRIO
 * cancelamento. A venda estornada só aparece no comprovante, em "RRN ORIGINAL".
 *
 * Conferências do retorno aprovado (qualquer divergência → `error`, nunca `approved`):
 * 1. valor: sempre que o retorno trouxer `amount`;
 * 2. RRN: só quando o pedido traz `rrn` E o comprovante traz "RRN ORIGINAL".
 * AUT e NSU do retorno não são comparados.
 */
export function verifyX990Refund(
  rawInput: unknown,
  order: SipagPaymentOrder,
  result: SipagResultPayload,
): SipagResultPayload {
  if ((order.operation ?? 'payment') !== 'cancellation' || order.transactionType === 'INSTANT_PAYMENT') return result;
  if (result.status !== 'approved') return result;
  const raw = parseRaw(rawInput);
  const rawAmount = pick(raw, ['amount', 'valor']);
  if (sipagAmountMatches(rawAmount, order.amountCents) === false) {
    return {
      ...result,
      status: 'error',
      displayMessage: `Estorno feito na maquineta com valor diferente do pedido (${String(
        rawAmount,
      )} em vez de ${formatCentsToBRL(order.amountCents)}) — confira qual venda foi estornada`,
    };
  }
  const expectedRrn = rrnDigits(order.rrn);
  const originalRrn = rrnDigits(x990ReceiptFields(raw).originalRrn);
  if (expectedRrn && originalRrn && expectedRrn !== originalRrn) {
    return {
      ...result,
      status: 'error',
      displayMessage: `Estorno feito na maquineta em outra venda (RRN ${originalRrn} em vez de ${expectedRrn}) — confira qual venda foi estornada`,
    };
  }
  return result;
}

/**
 * NSU, RRN e final do cartão só vêm nas linhas do comprovante (`receiptList[].lines`),
 * ex.: "EC: 100379120001       RRN: 417199900171", "NSU: 717844" e
 * "07/12/26 17:36:12       ************1234". O `transactionID` do JSON é o TID
 * do comprovante, não o NSU (conferido no X990 Pro em 07/12/2026).
 */
export function x990ReceiptFields(raw: Raw): {
  nsu?: string;
  rrn?: string;
  panLast4?: string;
  /** Só no comprovante de cancelamento: RRN da venda estornada ("RRN ORIGINAL:  417199900171"). */
  originalRrn?: string;
} {
  const receipts = pick(raw, ['receiptList']);
  if (!Array.isArray(receipts)) return {};
  const text = receipts
    .flatMap(r =>
      r && typeof r === 'object' && Array.isArray((r as Raw).lines) ? ((r as Raw).lines as unknown[]) : [],
    )
    .filter((line): line is string => typeof line === 'string')
    .join('\n');
  return {
    nsu: text.match(/\bNSU:\s*(\d+)/)?.[1],
    rrn: text.match(/\bRRN:\s*(\d+)/)?.[1],
    panLast4: text.match(/\*{4,}(\d{4})\b/)?.[1],
    originalRrn: text.match(/\bRRN ORIGINAL:\s*(\d+)/i)?.[1],
  };
}

type LibVerdict = 'approved' | 'denied' | 'canceled' | 'error';

/**
 * Campo `result` da lib. No terminal vem o NOME do status ("APPROVED", "DENIED");
 * a doc também cita 1/0, e o enum TRANSACTION_STATUS da lib tem CANCELLED/ERROR/UNKNOWN.
 */
function libVerdict(raw: Raw): LibVerdict | undefined {
  const r = pickString(raw, ['result', 'status', 'transactionResult']);
  if (r === undefined) return undefined;
  const v = r.toUpperCase();
  if (v === '1' || v === 'APPROVED' || v === 'APROVADA' || v === 'APROVADO' || v === 'TRUE') return 'approved';
  if (v === '0' || v === 'DENIED' || v === 'NEGADA' || v === 'NEGADO' || v === 'FALSE') return 'denied';
  if (v === 'CANCELLED' || v === 'CANCELED' || v === 'CANCELADA' || v === 'CANCELADO') return 'canceled';
  if (v === 'ERROR' || v === 'ERRO') return 'error';
  return undefined;
}

/** Código da Pos7Lib para "cancelado pelo operador" no app Sipag (conferido no X990 Pro em 07/12/2026). */
const POS7_OPERATOR_CANCEL = -2101;

/** Algum item do `mError` traz o código de cancelamento pelo operador? */
function hasOperatorCancel(raw: Raw): boolean {
  const errors = pick(raw, ['mError']);
  if (!Array.isArray(errors)) return false;
  return errors.some(
    e => e && typeof e === 'object' && pickInt(e as Raw, ['mPOS7ErrorCode', 'pos7ErrorCode']) === POS7_OPERATOR_CANCEL,
  );
}

/** O texto do erro diz que o emissor/rede negou (e não que a operação falhou)? */
const DENIAL_PATTERN = /negad|recusad|n[aã]o autoriz|denied|declin/i;

/**
 * JSON `resultData` da lib → corpo do PATCH /result.
 * Conferido no X990 Pro (07/12/2026): negada vem como result "DENIED" com
 * `mError` = [{ mErrorCode, mErrorDescription, mErrorType, mPOS7ErrorCode }] e
 * `authorizationCode`/`transactionID` vazios.
 * Cancelado pelo operador vem como result "DENIED" com mError
 * [{ mErrorDescription: "Cancelado", mErrorType: "WARNING", mPOS7ErrorCode: -2101 }],
 * sem `amount` nem `time`.
 */
export function normalizeX990Result(
  rawInput: unknown,
  order: SipagPaymentOrder,
  terminalModel: TerminalModel,
): SipagResultPayload {
  const raw = parseRaw(rawInput);
  const displayMessage = pickString(raw, ['displayMessage', 'message', 'msg']);
  const responseCode = pickString(raw, ['responseCode', 'codResposta']);
  const verdict = libVerdict(raw);
  // A lib devolve texto puro em alguns erros (ex.: "Atributo PackageName é obrigatório").
  const plainText =
    typeof rawInput === 'string' && Object.keys(raw).length === 0 && rawInput.trim() ? rawInput.trim() : undefined;
  // { integrationError: "STORAGE_PERMISSION_DENIED" | "PERMISSION_DENIED", message }
  const integrationError = pickString(raw, ['integrationError']);
  const mError =
    pickText(raw, ['mError', 'error', 'errorMessage']) ??
    (integrationError
      ? `${displayMessage ?? 'Falha de integração com o app Sipag'} (${integrationError})`
      : undefined) ??
    plainText;

  const base: SipagResultPayload = {
    status: 'error',
    responseCode,
    displayMessage: displayMessage ?? mError,
    merchantId: pickString(raw, ['merchantID', 'merchantId']),
    terminalModel,
  };

  if (verdict === 'approved' && !mError) {
    const receipt = x990ReceiptFields(raw);
    const result: SipagResultPayload = {
      ...base,
      status: 'approved',
      authorizationCode: pickString(raw, ['authorizationCode', 'authCode', 'autorizacao']),
      // NSU do comprovante; sem comprovante no retorno, cai no transactionID (TID).
      nsu: receipt.nsu ?? pickString(raw, ['nsu', 'transactionID', 'transactionId']),
      rrn: receipt.rrn,
      brand: pickString(raw, ['brand', 'bandeira']),
      panMasked: last4(pickString(raw, ['maskedPan', 'pan', 'cardNumber'])) ?? receipt.panLast4,
      installmentCount: pickInt(raw, ['installments', 'parcelas']),
      pixId: pickString(raw, ['pixId']),
      pixEndToEndId: pickString(raw, ['PixEnd2EndId', 'pixEnd2EndId', 'pixEndToEndId', 'endToEndId']),
    };
    if ((result.installmentCount ?? 0) < 2) delete result.installmentCount;
    return applyApprovalGuards(order, result);
  }

  if (verdict === 'canceled' || hasOperatorCancel(raw) || looksCanceled(mError, displayMessage)) {
    return { ...base, status: 'canceled', displayMessage: displayMessage ?? mError ?? 'Cancelado na maquineta' };
  }
  // Negada pela rede/emissor: "DENIED" sem erro, ou com erro cujo texto é a própria negativa.
  if (verdict === 'denied' && (!mError || DENIAL_PATTERN.test(mError))) {
    return { ...base, status: 'declined', displayMessage: displayMessage ?? mError ?? 'Transação negada' };
  }
  if (mError) {
    return { ...base, status: 'error', displayMessage: mError };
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

export const STORAGE_BLOCKER =
  'Falta a permissão "Gerenciar todos os arquivos" — sem ela a biblioteca Sipag não devolve o resultado';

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
        result: verifyX990Refund(
          outcome.raw,
          request.order,
          normalizeX990Result(outcome.raw, request.order, terminalModel),
        ),
      };
    },
    async checkReady() {
      // A lib lê o resultado em Documents/operation_result.json: sem "Gerenciar todos os
      // arquivos" (Android 11+) ela abre as configurações e nunca chama o callback.
      const ok = await SipagHost.hasAllFilesAccess().catch(() => true);
      return ok ? null : STORAGE_BLOCKER;
    },
    async lastTransaction() {
      const raw = await native().getLastTransaction();
      return raw ? x990LastTransaction(raw, terminalModel) : null;
    },
    async reprint(kind) {
      await runNativeTransaction(
        'SipagApiX990',
        kind === 'pix'
          ? { typeTransaction: 'REPRINTERPIX', pixReprinter: true, idTransactionPartinner: 1, receipt: true }
          : { typeTransaction: 'REPRINTER', idTransactionPartinner: 1, receipt: true },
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
