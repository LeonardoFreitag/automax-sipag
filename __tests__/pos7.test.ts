import { buildPos7Request, isPos7PixProcessing, normalizePos7Result, POS7_FIELDS as F } from '../src/providers/pos7';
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
  it('venda em centavos com modo de parcelamento', () => {
    const req = buildPos7Request(
      order({ transactionType: 'CREDIT', installmentType: 'ISSUER', installmentCount: 6 }),
      7,
    );
    expect(req[F.amount]).toBe(1000);
    expect(req[F.instNum]).toBe(6);
    expect(req[F.partnerId]).toBe(7);
  });
  it('estorno usa refundId = nsu (ou rrn) e pix usa refundPixId', () => {
    expect(buildPos7Request(order({ operation: 'cancellation', nsu: '123' }), 1)[F.refundId]).toBe('123');
    expect(buildPos7Request(order({ operation: 'cancellation', rrn: '999' }), 1)[F.refundId]).toBe('999');
    expect(() => buildPos7Request(order({ operation: 'cancellation' }), 1)).toThrow(MappingError);
    expect(
      buildPos7Request(order({ operation: 'cancellation', transactionType: 'INSTANT_PAYMENT', pixId: 'P' }), 1)[
        F.refundPixId
      ],
    ).toBe('P');
  });
});

describe('normalizePos7Result', () => {
  it('aprovado com STAN/RRN', () => {
    const raw = {
      resStatus: 0,
      resAuthorization: '111222',
      resStan: '000123',
      resRrn: '883600000021',
      resBrandName: 'VISA',
      resMaskedPan: '411111******1111',
    };
    expect(normalizePos7Result(raw, order(), 'P2')).toMatchObject({
      status: 'approved',
      authorizationCode: '111222',
      nsu: '000123',
      rrn: '883600000021',
      brand: 'VISA',
      panMasked: '1111',
      terminalModel: 'P2',
    });
  });
  it('pix em processamento é detectado', () => {
    expect(isPos7PixProcessing({ resStatus: 6 })).toBe(true);
    expect(isPos7PixProcessing({ resStatus: 0 })).toBe(false);
  });
  it('erro nativo e recusa', () => {
    expect(normalizePos7Result({ nativeError: 'POS7 não instalado' }, order(), 'P2').status).toBe('error');
    expect(normalizePos7Result({ resStatus: 5, resMessage: 'NEGADA' }, order(), 'P2').status).toBe('declined');
    expect(normalizePos7Result({ resStatus: 9, resMessage: 'Cancelada pelo operador' }, order(), 'P2').status).toBe(
      'canceled',
    );
  });
});
