import { buildX990Request, normalizeX990Result, x990LastTransaction } from '../src/providers/apix990';
import { MappingError } from '../src/providers/types';
import type { SipagPaymentOrder } from '../src/types/sipagPayment';

const order = (o: Partial<SipagPaymentOrder> = {}): SipagPaymentOrder => ({
  id: 'o1',
  terminalId: 'CAIXA01',
  amountCents: 15990,
  transactionType: 'CREDIT',
  installmentType: 'NONE',
  status: 'sent_to_terminal',
  ...o,
});

describe('buildX990Request', () => {
  it('crédito parcelado loja 3x', () => {
    expect(buildX990Request(order({ installmentType: 'MERCHANT', installmentCount: 3 }), 42)).toEqual({
      typeTransaction: 'TRANSACTION',
      product: 'CREDITO',
      amount: '159,90',
      creditType: 'PARCELADOLOJA',
      installments: 3,
      idTransactionPartinner: 42,
      receipt: true,
    });
  });
  it('emissor 12x, débito, voucher e pix', () => {
    expect(buildX990Request(order({ installmentType: 'ISSUER', installmentCount: 12 }), 1).creditType).toBe(
      'PARCELADOEMISSAOR',
    );
    const debit = buildX990Request(
      order({ transactionType: 'DEBIT', installmentType: 'MERCHANT', installmentCount: 3 }),
      1,
    );
    expect(debit.product).toBe('DEBITO');
    expect(debit.creditType).toBeUndefined();
    expect(buildX990Request(order({ transactionType: 'VOUCHER' }), 1).product).toBe('VOUCHER');
    expect(buildX990Request(order({ transactionType: 'INSTANT_PAYMENT' }), 1).product).toBe('PIX');
  });
  it('rejeita parcelamento inválido e valor zero', () => {
    expect(() => buildX990Request(order({ installmentType: 'ISSUER', installmentCount: 1 }), 1)).toThrow(MappingError);
    expect(() => buildX990Request(order({ installmentType: 'ISSUER', installmentCount: 100 }), 1)).toThrow(
      MappingError,
    );
    expect(() => buildX990Request(order({ installmentType: 'MERCHANT' }), 1)).toThrow(MappingError);
    expect(() => buildX990Request(order({ amountCents: 0 }), 1)).toThrow(MappingError);
  });
  it('estornos', () => {
    expect(buildX990Request(order({ operation: 'cancellation' }), 1).typeTransaction).toBe('CANCELTRANSACTION');
    expect(
      buildX990Request(order({ operation: 'cancellation', transactionType: 'INSTANT_PAYMENT', pixId: 'PX1' }), 1),
    ).toMatchObject({
      typeTransaction: 'PIXREVERSE',
      pixId: 'PX1',
    });
    expect(() => buildX990Request(order({ operation: 'cancellation', transactionType: 'INSTANT_PAYMENT' }), 1)).toThrow(
      MappingError,
    );
  });
});

describe('normalizeX990Result', () => {
  const approvedCard = {
    result: 1,
    transactionID: '734354',
    merchantID: '000000000180',
    authorizationCode: '644098',
    amount: '159,90',
    installments: 3,
    brand: 'MASTERCARD',
    maskedPan: '5000********1234',
    responseCode: '00',
    displayMessage: 'APROVADA',
  };
  it('aprovado de cartão', () => {
    expect(normalizeX990Result(JSON.stringify(approvedCard), order(), 'X990')).toEqual({
      status: 'approved',
      authorizationCode: '644098',
      nsu: '734354',
      brand: 'MASTERCARD',
      panMasked: '1234',
      installmentCount: 3,
      merchantId: '000000000180',
      responseCode: '00',
      displayMessage: 'APROVADA',
      terminalModel: 'X990',
      pixId: undefined,
      pixEndToEndId: undefined,
    });
  });
  it('aceita "APPROVED" e resultData embrulhado', () => {
    const r = normalizeX990Result({ resultData: { ...approvedCard, result: 'APPROVED' } }, order(), 'DX8000');
    expect(r.status).toBe('approved');
    expect(r.terminalModel).toBe('DX8000');
  });
  it('aprovado sem autorização vira error', () => {
    const r = normalizeX990Result({ ...approvedCard, authorizationCode: '' }, order(), 'X990');
    expect(r.status).toBe('error');
    expect(r.displayMessage).toMatch(/autoriza/);
  });
  it('pix aprovado exige E2E', () => {
    const pix = { result: 1, pixId: 'PX', PixEnd2EndId: 'E0203', amount: '10,00' };
    expect(normalizeX990Result(pix, order({ transactionType: 'INSTANT_PAYMENT' }), 'X990')).toMatchObject({
      status: 'approved',
      pixId: 'PX',
      pixEndToEndId: 'E0203',
    });
    expect(
      normalizeX990Result({ ...pix, PixEnd2EndId: '' }, order({ transactionType: 'INSTANT_PAYMENT' }), 'X990').status,
    ).toBe('error');
  });
  it('recusa, cancelamento e erro', () => {
    expect(
      normalizeX990Result({ result: 0, responseCode: '51', displayMessage: 'SALDO INSUFICIENTE' }, order(), 'X990'),
    ).toMatchObject({
      status: 'declined',
      responseCode: '51',
    });
    expect(normalizeX990Result({ result: 0, displayMessage: 'OPERACAO CANCELADA' }, order(), 'X990').status).toBe(
      'canceled',
    );
    expect(normalizeX990Result({ mError: 'Tempo esgotado' }, order(), 'X990').status).toBe('canceled');
    expect(normalizeX990Result({ mError: 'Falha de comunicacao' }, order(), 'X990').status).toBe('error');
    expect(normalizeX990Result('lixo', order(), 'X990').status).toBe('error');
  });
  it('estorno aprovado não exige autorização', () => {
    expect(
      normalizeX990Result({ result: 1, transactionID: '9' }, order({ operation: 'cancellation' }), 'X990').status,
    ).toBe('approved');
  });
  it('última transação para órfãos', () => {
    const last = x990LastTransaction(JSON.stringify({ ...approvedCard, time: '26/10/2026 14:30:05' }), 'X990');
    expect(last?.amountCents).toBe(15990);
    expect(last?.time).toBe(new Date(2026, 9, 26, 14, 30, 5).getTime());
    expect(last?.result.status).toBe('approved');
    expect(x990LastTransaction('', 'X990')).toBeNull();
  });
});
