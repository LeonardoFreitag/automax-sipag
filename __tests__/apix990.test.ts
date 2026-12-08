import {
  buildX990Request,
  refundOperatorHint,
  normalizeX990Result,
  sipagAmountMatches,
  verifyX990Refund,
  x990LastTransaction,
} from '../src/providers/apix990';
import { MappingError } from '../src/providers/types';
import type { SipagPaymentOrder } from '../src/types/sipagPayment';
import {
  refundAboveThousand,
  refundWithOriginalRrn,
  X990_DEBIT_HOST_DENIED,
  X990_DENIED,
  X990_NO_NETWORK,
  X990_OPERATOR_CANCEL,
  X990_PIX_NO_KEY,
  X990_REFUND_APPROVED,
  X990_REFUND_HOST_DENIED,
  X990_SALE_APPROVED,
  X990_SALE_CANCEL_BY_X,
} from './support/x990Fixtures';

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
  it('à vista vai como CreditInfo(AVISTA, 0) e o valor sem separador de milhar', () => {
    expect(buildX990Request(order({ amountCents: 123456 }), 7)).toEqual({
      typeTransaction: 'TRANSACTION',
      product: 'CREDITO',
      amount: '1234,56',
      creditType: 'AVISTA',
      installments: 0,
      idTransactionPartinner: 7,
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
    // Doc Sipag: cancelamento de cartão e estorno Pix vão sem product/amount.
    expect(buildX990Request(order({ operation: 'cancellation' }), 1)).toEqual({
      typeTransaction: 'CANCELTRANSACTION',
      idTransactionPartinner: 1,
      receipt: true,
    });
    expect(
      buildX990Request(order({ operation: 'cancellation', transactionType: 'INSTANT_PAYMENT', pixId: 'PX1' }), 1),
    ).toEqual({
      typeTransaction: 'PIXREVERSE',
      pixId: 'PX1',
      idTransactionPartinner: 1,
      receipt: true,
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
  it('mError em lista, erro de integração e texto puro', () => {
    expect(normalizeX990Result({ ...approvedCard, mError: [] }, order(), 'X990').status).toBe('approved');
    expect(normalizeX990Result({ result: 0, mError: ['Falha de comunicacao'] }, order(), 'X990')).toMatchObject({
      status: 'error',
      displayMessage: 'Falha de comunicacao',
    });
    const denied = normalizeX990Result(
      '{"integrationError":"STORAGE_PERMISSION_DENIED","message":"Não foi possível ler o resultado"}',
      order(),
      'X990',
    );
    expect(denied.status).toBe('error');
    expect(denied.displayMessage).toMatch(/STORAGE_PERMISSION_DENIED/);
    expect(normalizeX990Result('Atributo PackageName é obrigatório', order(), 'X990')).toMatchObject({
      status: 'error',
      displayMessage: 'Atributo PackageName é obrigatório',
    });
  });
  it('estorno de cartão: valor do retorno é conferido com o pedido', () => {
    const refund = order({ operation: 'cancellation', nsu: '734354', authorizationCode: '644098' });
    const ok = { status: 'approved' as const, nsu: '9' };
    expect(verifyX990Refund({ result: 1, amount: '159,90' }, refund, ok).status).toBe('approved');
    expect(verifyX990Refund({ result: 1, amount: '15990' }, refund, ok).status).toBe('approved');
    // Retorno sem valor: não há como conferir, mantém o desfecho da lib.
    expect(verifyX990Refund({ result: 1 }, refund, ok).status).toBe('approved');
    const wrong = verifyX990Refund({ result: 1, amount: '20,00' }, refund, ok);
    expect(wrong.status).toBe('error');
    expect(wrong.displayMessage).toMatch(/valor diferente/);
    // Não se aplica a pagamento, a estorno Pix nem a desfecho não aprovado.
    expect(verifyX990Refund({ amount: '20,00' }, order(), ok).status).toBe('approved');
    expect(
      verifyX990Refund(
        { amount: '20,00' },
        order({ operation: 'cancellation', transactionType: 'INSTANT_PAYMENT' }),
        ok,
      ).status,
    ).toBe('approved');
    expect(verifyX990Refund({ amount: '20,00' }, refund, { status: 'declined' }).status).toBe('declined');
  });
  it('sipagAmountMatches aceita centavos ou reais inteiros', () => {
    expect(sipagAmountMatches('10,00', 1000)).toBe(true);
    expect(sipagAmountMatches('1000', 1000)).toBe(true);
    expect(sipagAmountMatches('10', 1000)).toBe(true);
    expect(sipagAmountMatches('10,01', 1000)).toBe(false);
    expect(sipagAmountMatches(undefined, 1000)).toBeUndefined();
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

describe('retorno real do X990 Pro (homologação 07/12/2026)', () => {
  // JSON cru de uma venda negada (app Sipag 11.11.1-L1420E, lib 0.0.11).
  const deniedRaw =
    '{"aid":"A0000000041010","amount":"000000001000","authorizationCode":"","brand":"MASTERCARD","cardHolder":"",' +
    '"installmentType":"INSTALLMENT_NONE","installments":0,"label":"MASTERCARD","mError":[{"mErrorCode":"GENERIC_ERROR",' +
    '"mErrorDescription":"Transação negada,\\rtente novamente.","mErrorType":"ERROR","mPOS7ErrorCode":-2110}],' +
    '"product":"CREDIT","receiptList":[],"responseCode":0,"result":"DENIED","time":"Dec 7, 2026 11:23:13 AM","transactionID":""}';

  it('negada vira declined com a descrição do erro, sem JSON na mensagem', () => {
    const result = normalizeX990Result(deniedRaw, order({ amountCents: 1000 }), 'X990PRO');
    expect(result).toMatchObject({
      status: 'declined',
      responseCode: '0',
      displayMessage: 'Transação negada, tente novamente.',
      terminalModel: 'X990PRO',
    });
    expect(result.authorizationCode).toBeUndefined();
    expect(result.nsu).toBeUndefined();
  });
  it('DENIED com erro que não é negativa continua error; CANCELLED vira canceled', () => {
    const comm = { result: 'DENIED', mError: [{ mErrorCode: 'COMM', mErrorDescription: 'Falha de comunicação' }] };
    expect(normalizeX990Result(comm, order(), 'X990PRO')).toMatchObject({
      status: 'error',
      displayMessage: 'Falha de comunicação',
    });
    expect(normalizeX990Result({ result: 'CANCELLED' }, order(), 'X990PRO').status).toBe('canceled');
    expect(normalizeX990Result({ result: 'ERROR' }, order(), 'X990PRO').status).toBe('error');
  });
  it('amount com zeros à esquerda é sempre centavos', () => {
    expect(sipagAmountMatches('000000001000', 1000)).toBe(true);
    expect(sipagAmountMatches('000000123456', 123456)).toBe(true);
    // R$ 0,10 estornado não pode passar por um pedido de R$ 10,00.
    expect(sipagAmountMatches('000000000010', 1000)).toBe(false);
  });
  it('última transação: valor em centavos e horário no formato do Gson, sem partnerId', () => {
    const last = x990LastTransaction(deniedRaw, 'X990PRO');
    expect(last).toMatchObject({ amountCents: 1000, partnerId: undefined });
    expect(last?.time).toBe(new Date(2026, 11, 7, 11, 23, 13).getTime());
    expect(last?.result.status).toBe('declined');
  });
  it('aprovada: NSU, RRN e final do cartão vêm do comprovante; transactionID é o TID', () => {
    const line = (text: string) => `${text}\u0000`;
    const approvedRaw = {
      aid: 'A0000000041010D07613',
      amount: '000000001200',
      authorizationCode: '294892',
      brand: 'MASTERCARD',
      cardHolder: '',
      displayMessage: 'APROVADA\n',
      installmentType: 'INSTALLMENT_NONE',
      installments: 0,
      label: 'Credito',
      mError: [null],
      product: 'CREDIT',
      receiptList: [
        {
          isLogo: false,
          isReprint: false,
          lines: [
            line('         Via do Estabelecimento         '),
            line('CPF: 10.738.610/0001-40      AUT: 294892'),
            line('TERM: 20168416         TID: 201poiv8nmkr'),
            line('EC: 100379120001       RRN: 417199900171'),
            line('NSU: 717844                             '),
            line('07/12/26 17:36:12       ************1234'),
            line('\t\u000bVALOR VENDA: R$  12,00                '),
          ],
          receiptOwnwer: 0,
        },
      ],
      responseCode: 0,
      result: 'APPROVED',
      time: 'Dec 7, 2026 5:36:12 PM',
      transactionID: '201poiv8nmkr',
    };
    expect(normalizeX990Result(approvedRaw, order({ amountCents: 1200 }), 'X990PRO')).toEqual({
      status: 'approved',
      responseCode: '0',
      displayMessage: 'APROVADA',
      terminalModel: 'X990PRO',
      authorizationCode: '294892',
      nsu: '717844',
      rrn: '417199900171',
      brand: 'MASTERCARD',
      panMasked: '1234',
    });
    // Sem comprovante no retorno, o nsu cai no transactionID.
    expect(normalizeX990Result({ ...approvedRaw, receiptList: [] }, order({ amountCents: 1200 }), 'X990PRO').nsu).toBe(
      '201poiv8nmkr',
    );
  });
  it('cancelado pelo operador: DENIED com mPOS7ErrorCode -2101 vira canceled', () => {
    const canceledRaw =
      '{"installments":0,"mError":[{"mErrorCode":"GENERIC_ERROR","mErrorDescription":"Cancelado","mErrorType":"WARNING",' +
      '"mPOS7ErrorCode":-2101}],"receiptList":[],"responseCode":0,"result":"DENIED"}';
    expect(normalizeX990Result(canceledRaw, order(), 'X990PRO')).toMatchObject({
      status: 'canceled',
      displayMessage: 'Cancelado',
    });
    // O código decide mesmo que o texto mude.
    const other = { result: 'DENIED', mError: [{ mErrorDescription: 'Operação interrompida', mPOS7ErrorCode: -2101 }] };
    expect(normalizeX990Result(other, order(), 'X990PRO').status).toBe('canceled');
  });
});

describe('estorno de cartão na X990: conferência por valor e por RRN ORIGINAL', () => {
  const SALE_RRN = '417199900171';
  const refundOrder = (o: Partial<SipagPaymentOrder> = {}) =>
    order({
      operation: 'cancellation',
      amountCents: 1200,
      nsu: '717844',
      rrn: SALE_RRN,
      authorizationCode: '294892',
      ...o,
    });
  /** Mesmo caminho do provider: normaliza o retorno e confere o estorno. */
  const outcome = (raw: unknown, o: SipagPaymentOrder) =>
    verifyX990Refund(raw, o, normalizeX990Result(raw, o, 'X990PRO'));

  it('fixtures reais: venda aprovada, negada com AUT e cancelamento pelo operador', () => {
    const sale = normalizeX990Result(JSON.stringify(X990_SALE_APPROVED), order({ amountCents: 1200 }), 'X990PRO');
    expect(sale).toMatchObject({ status: 'approved', nsu: '717844', rrn: SALE_RRN, authorizationCode: '294892' });
    const denied = normalizeX990Result(JSON.stringify(X990_DENIED), order({ amountCents: 1000 }), 'X990PRO');
    expect(denied).toMatchObject({ status: 'declined', displayMessage: 'Transação negada, tente novamente.' });
    expect(denied.authorizationCode).toBeUndefined();
    expect(normalizeX990Result(X990_OPERATOR_CANCEL, refundOrder(), 'X990PRO').status).toBe('canceled');
  });

  it('Pix sem chave cadastrada no estabelecimento (-2258) → error com a mensagem da Sipag em uma linha', () => {
    const pix = order({ amountCents: 100, transactionType: 'INSTANT_PAYMENT' });
    const result = normalizeX990Result(JSON.stringify(X990_PIX_NO_KEY), pix, 'X990PRO');
    expect(result).toMatchObject({ status: 'error', displayMessage: 'Chave Pix não cadastrada.' });
    expect(result.pixId).toBeUndefined();
    expect(result.nsu).toBeUndefined();
  });

  it('cancelamento pelo X de "Apresente o cartão" (-2101 com amount e campos vazios) → canceled', () => {
    const result = normalizeX990Result(JSON.stringify(X990_SALE_CANCEL_BY_X), order({ amountCents: 1300 }), 'X990PRO');
    expect(result).toMatchObject({ status: 'canceled', displayMessage: 'Cancelado' });
    expect(result.authorizationCode).toBeUndefined();
    expect(result.nsu).toBeUndefined();
    expect(result.brand).toBeUndefined();
  });

  it('débito negado pelo autorizador (12, product DEBIT) → declined', () => {
    const debit = order({ amountCents: 500, transactionType: 'DEBIT' });
    const result = normalizeX990Result(JSON.stringify(X990_DEBIT_HOST_DENIED), debit, 'X990PRO');
    expect(result).toMatchObject({ status: 'declined', responseCode: '12' });
    expect(result.displayMessage).toContain('TRANS INVALIDA');
    expect(result.nsu).toBeUndefined();
  });

  it('estorno de venda acima de R$ 999,99: valor em centavos confere e o RRN ORIGINAL decide', () => {
    const big = refundOrder({ amountCents: 123456, rrn: '853999900201' });
    expect(outcome(JSON.stringify(refundAboveThousand('853999900201')), big).status).toBe('approved');
    expect(outcome(JSON.stringify(refundAboveThousand('853999900202')), big).status).toBe('error');
    expect(
      outcome(JSON.stringify(refundAboveThousand('853999900201')), refundOrder({ rrn: '853999900201' })).status,
    ).toBe('error');
  });

  it('maquineta sem rede durante a cobrança (-2140) → error com a mensagem da Sipag, sem dados de aprovação', () => {
    const result = normalizeX990Result(JSON.stringify(X990_NO_NETWORK), order({ amountCents: 9125 }), 'X990PRO');
    expect(result).toMatchObject({ status: 'error', displayMessage: 'Sem conexão celular. Tente novamente.' });
    expect(result.authorizationCode).toBeUndefined();
    expect(result.nsu).toBeUndefined();
  });

  it('estorno negado pelo autorizador (91, sem mError nem comprovante) → declined, nunca approved', () => {
    const denied = outcome(JSON.stringify(X990_REFUND_HOST_DENIED), refundOrder());
    expect(denied).toMatchObject({ status: 'declined', responseCode: '91' });
    expect(denied.displayMessage).toContain('REFAZER TRANSACAO');
    expect(denied.authorizationCode).toBeUndefined();
    expect(denied.nsu).toBeUndefined();
  });

  it('RRN ORIGINAL igual ao rrn do pedido → approved, com os dados do próprio cancelamento', () => {
    expect(outcome(JSON.stringify(X990_REFUND_APPROVED), refundOrder())).toMatchObject({
      status: 'approved',
      authorizationCode: '590394',
      nsu: '717846',
      rrn: '473099900016',
      panMasked: '1234',
    });
  });

  it('compara só os dígitos do RRN', () => {
    expect(outcome(X990_REFUND_APPROVED, refundOrder({ rrn: ' 4171.9990-0171 ' })).status).toBe('approved');
    expect(outcome(refundWithOriginalRrn('0417199900171'), refundOrder()).status).toBe('approved');
  });

  it('RRN ORIGINAL diferente (outra venda de mesmo valor) → error, nunca approved', () => {
    const result = outcome(refundWithOriginalRrn('417199900999'), refundOrder());
    expect(result.status).toBe('error');
    expect(result.displayMessage).toMatch(/outra venda/);
    expect(result.displayMessage).toMatch(/417199900999/);
    expect(result.displayMessage).toMatch(/confira qual venda foi estornada/);
  });

  it('pedido sem rrn (venda antiga) → vale só o valor', () => {
    expect(outcome(refundWithOriginalRrn('417199900999'), refundOrder({ rrn: undefined })).status).toBe('approved');
    expect(outcome(refundWithOriginalRrn('417199900999'), refundOrder({ rrn: null })).status).toBe('approved');
    expect(outcome(refundWithOriginalRrn('417199900999'), refundOrder({ rrn: '' })).status).toBe('approved');
  });

  it('retorno sem RRN ORIGINAL (sem comprovante) → vale só o valor', () => {
    expect(outcome({ ...X990_REFUND_APPROVED, receiptList: [] }, refundOrder()).status).toBe('approved');
  });

  it('valor diferente → error mesmo com o RRN certo', () => {
    const result = outcome(X990_REFUND_APPROVED, refundOrder({ amountCents: 15990 }));
    expect(result.status).toBe('error');
    expect(result.displayMessage).toMatch(/valor diferente/);
  });

  it('AUT e NSU do retorno não são comparados com os do pedido', () => {
    const o = refundOrder({ nsu: '000001', authorizationCode: '000002' });
    expect(outcome(X990_REFUND_APPROVED, o).status).toBe('approved');
  });

  it('não confere venda nem estorno Pix', () => {
    const wrong = refundWithOriginalRrn('417199900999');
    const ok = { status: 'approved' as const };
    expect(verifyX990Refund(wrong, refundOrder({ operation: 'payment' }), ok).status).toBe('approved');
    expect(verifyX990Refund(wrong, refundOrder({ transactionType: 'INSTANT_PAYMENT' }), ok).status).toBe('approved');
  });

  it('dica ao operador mostra valor, NSU, RRN e AUT da venda', () => {
    expect(refundOperatorHint(refundOrder())).toBe(
      'Estorno: no app Sipag, escolha esta venda — Valor R$ 12,00 · NSU 717844 · RRN 417199900171 · AUT 294892',
    );
    expect(refundOperatorHint(refundOrder({ rrn: undefined }))).not.toMatch(/RRN/);
  });
});
