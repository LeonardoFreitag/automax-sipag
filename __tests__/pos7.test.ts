import {
  buildPos7Request,
  isPos7PixProcessing,
  normalizePos7Result,
  pos7TrsId,
  POS7_FIELDS as F,
} from '../src/providers/pos7';
import { parseLibTime } from '../src/providers/rawUtils';
import { MappingError } from '../src/providers/types';
import type { SipagPaymentOrder } from '../src/types/sipagPayment';

const order = (o: Partial<SipagPaymentOrder> = {}): SipagPaymentOrder => ({
  id: 'o1',
  terminalId: 'CAIXA01',
  amountCents: 1000,
  transactionType: 'DEBIT',
  status: 'sent_to_terminal',
  ...o,
});

describe('buildPos7Request', () => {
  it('usa os nomes reais dos setters do ParamIn', () => {
    expect(F).toMatchObject({
      trsType: 'trsType',
      amount: 'trsAmount',
      product: 'trsProduct',
      instMode: 'trsInstMode',
      instNum: 'trsInstallments',
      partnerId: 'trsId',
      refundId: 'trsRefundId',
      refundPixId: 'trsRefundPixId',
      printReceipt: 'trsReceipt',
    });
  });
  it('débito à vista: centavos em string, 1 parcela, sem modo de parcelamento', () => {
    expect(buildPos7Request(order(), 7)).toEqual({
      trsType: 1,
      trsAmount: '1000',
      trsProduct: 2,
      trsInstallments: 1,
      trsId: '7',
      trsReceipt: true,
    });
  });
  it('crédito parcelado emissor e loja, voucher', () => {
    const issuer = buildPos7Request(
      order({ transactionType: 'CREDIT', installmentType: 'ISSUER', installmentCount: 6 }),
      7,
    );
    expect(issuer).toMatchObject({ trsProduct: 1, trsInstallments: 6, trsInstMode: 2 });
    expect(
      buildPos7Request(order({ transactionType: 'CREDIT', installmentType: 'MERCHANT', installmentCount: 3 }), 7)
        .trsInstMode,
    ).toBe(1);
    expect(buildPos7Request(order({ transactionType: 'VOUCHER' }), 7).trsProduct).toBe(4);
  });
  it('pix é pagamento (tipo 1) com produto 8', () => {
    expect(buildPos7Request(order({ transactionType: 'INSTANT_PAYMENT' }), 7)).toEqual({
      trsType: 1,
      trsProduct: 8,
      trsAmount: '1000',
      trsId: '7',
      trsReceipt: true,
    });
  });
  it('estorno usa trsRefundId = nsu (ou rrn) e pix usa trsRefundPixId (tipo 21)', () => {
    expect(buildPos7Request(order({ operation: 'cancellation', nsu: '123' }), 1)).toMatchObject({
      trsType: 2,
      trsRefundId: '123',
    });
    expect(buildPos7Request(order({ operation: 'cancellation', rrn: '999' }), 1)[F.refundId]).toBe('999');
    expect(() => buildPos7Request(order({ operation: 'cancellation' }), 1)).toThrow(MappingError);
    expect(
      buildPos7Request(order({ operation: 'cancellation', transactionType: 'INSTANT_PAYMENT', pixId: 'P' }), 1),
    ).toMatchObject({ trsType: 21, trsRefundPixId: 'P' });
  });
  it('trsId das consultas Pix não repete o da cobrança e cabe em 12 dígitos', () => {
    expect(pos7TrsId(2147483647)).toBe('2147483647');
    expect(pos7TrsId(2147483647, 1)).toBe('214748364701');
    expect(pos7TrsId(2147483647, 24)).toHaveLength(12);
  });
});

describe('normalizePos7Result', () => {
  const approved = {
    status: 0,
    response: 0,
    resId: '7',
    resAuthorization: '111222',
    resStan: '000123',
    resRrn: '883600000021',
    resLabel: 'VISA CREDITO',
    pan: '411111******1111',
    resInstallments: 1,
    merchantId: '000000000180',
  };
  it('aprovado com STAN/RRN', () => {
    expect(normalizePos7Result(approved, order(), 'P2', '7')).toMatchObject({
      status: 'approved',
      authorizationCode: '111222',
      nsu: '000123',
      rrn: '883600000021',
      brand: 'VISA CREDITO',
      panMasked: '1111',
      merchantId: '000000000180',
      terminalModel: 'P2',
    });
  });
  it('o desfecho vem de `response`, nunca de `status` (estado do POS7)', () => {
    expect(normalizePos7Result({ status: 0, response: 1, resDisplay: 'NEGADA' }, order(), 'P2')).toMatchObject({
      status: 'declined',
      displayMessage: 'NEGADA',
    });
    expect(normalizePos7Result({ status: 0 }, order(), 'P2').status).toBe('error');
  });
  it('resId diferente do trsId enviado descarta a resposta', () => {
    const r = normalizePos7Result(approved, order(), 'P2', '8');
    expect(r.status).toBe('error');
    expect(r.displayMessage).toMatch(/não corresponde/);
  });
  it('códigos de response: cancelado, falha, estado inválido, indisponível', () => {
    expect(normalizePos7Result({ response: 2 }, order(), 'P2').status).toBe('canceled');
    expect(normalizePos7Result({ response: 3, resErrorCode: 3005 }, order(), 'P2')).toMatchObject({
      status: 'error',
      responseCode: '3005',
    });
    expect(normalizePos7Result({ response: 4 }, order(), 'P2').status).toBe('error');
    expect(normalizePos7Result({ response: 5 }, order(), 'P2').status).toBe('error');
  });
  it('pix: em processamento é detectado; aprovado exige E2E', () => {
    expect(isPos7PixProcessing({ response: 6 })).toBe(true);
    expect(isPos7PixProcessing({ response: 0 })).toBe(false);
    expect(isPos7PixProcessing({ status: 6 })).toBe(false);
    const pix = order({ transactionType: 'INSTANT_PAYMENT' });
    expect(normalizePos7Result({ response: 0, resPixId: 'PX', resPixEndToEndId: 'E0203' }, pix, 'P2')).toMatchObject({
      status: 'approved',
      pixId: 'PX',
      pixEndToEndId: 'E0203',
    });
    expect(normalizePos7Result({ response: 0, resPixId: 'PX' }, pix, 'P2').status).toBe('error');
  });
  it('erro nativo', () => {
    expect(normalizePos7Result({ nativeError: 'POS7 não instalado' }, order(), 'P2').status).toBe('error');
  });
  it('horário AAMMDDhhmmss do getResTime', () => {
    expect(parseLibTime('261130143005')).toBe(new Date(2026, 10, 30, 14, 30, 5).getTime());
  });
});
