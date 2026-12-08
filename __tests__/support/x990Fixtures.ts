/**
 * Retornos reais da lib X990 (api-sipag 0.0.11, app Sipag 11.11.1-L1420E) colhidos
 * no X990 Pro em 07/12/2026, rede de testes 0180. Os identificadores da transação
 * (AUT, TID, NSU, RRN) são os reais; nome do portador e final do cartão foram
 * trocados por valores fictícios.
 */
const line = (text: string) => `${text}\u0000`;

/** Nome fictício no formato que a lib devolve ("SOBRENOME/NOME"). */
export const FAKE_CARDHOLDER = 'PORTADOR/FULANO TESTE';

const receipt = (lines: string[]) => ({ isLogo: false, isReprint: false, lines: lines.map(line), receiptOwnwer: 0 });

/** Venda negada com chip: o host devolveu autorização, mas o resultado final é DENIED. */
export const X990_DENIED = {
  aid: 'A0000000041010',
  amount: '000000001000',
  authorizationCode: '924286',
  brand: 'MASTERCARD',
  cardHolder: FAKE_CARDHOLDER,
  installmentType: 'INSTALLMENT_NONE',
  installments: 0,
  label: 'Mastercard',
  mError: [
    {
      mErrorCode: 'GENERIC_ERROR',
      mErrorDescription: 'Transação negada,\rtente novamente.',
      mErrorType: 'ERROR',
      mPOS7ErrorCode: -2110,
    },
  ],
  product: 'CREDIT',
  receiptList: [],
  responseCode: 0,
  result: 'DENIED',
  time: 'Dec 7, 2026 5:30:09 PM',
  transactionID: '000000000000',
};

/** Venda aprovada: crédito à vista R$ 12,00. */
export const X990_SALE_APPROVED = {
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
    receipt([
      '                                        ',
      '         Via do Estabelecimento         ',
      '                                        ',
      'O BOTICARIO                             ',
      'GUARULHOS SP                            ',
      'CPF: 10.738.610/0001-40      AUT: 294892',
      'TERM: 20168416         TID: 201poiv8nmkr',
      'EC: 100379120001       RRN: 417199900171',
      'NSU: 717844                             ',
      '                                        ',
      'MASTERCARD Credito                      ',
      '                                        ',
      '07/12/26 17:36:12       ************1234',
      '\t\u000bVALOR VENDA: R$  12,00                ',
      '                                        ',
    ]),
  ],
  responseCode: 0,
  result: 'APPROVED',
  time: 'Dec 7, 2026 5:36:12 PM',
  transactionID: '201poiv8nmkr',
};

/** Operador saiu da tela do app Sipag sem concluir. */
export const X990_OPERATOR_CANCEL = {
  installments: 0,
  mError: [
    { mErrorCode: 'GENERIC_ERROR', mErrorDescription: 'Cancelado', mErrorType: 'WARNING', mPOS7ErrorCode: -2101 },
  ],
  receiptList: [],
  responseCode: 0,
  result: 'DENIED',
};

/** Venda Pix em estabelecimento sem chave Pix (07/12/2026): volta na hora, sem QR, sem `amount` e sem comprovante. */
export const X990_PIX_NO_KEY = {
  installments: 0,
  mError: [
    {
      mErrorCode: 'GENERIC_ERROR',
      mErrorDescription: 'Chave Pix\rnão cadastrada.',
      mErrorType: 'WARNING',
      mPOS7ErrorCode: -2258,
    },
  ],
  receiptList: [],
  responseCode: 0,
  result: 'DENIED',
};

/** Cancelamento pelo X da tela "Apresente o cartão" (07/12/2026): -2101 com `amount`, `time` e campos de cartão vazios. */
export const X990_SALE_CANCEL_BY_X = {
  aid: '',
  amount: '000000001300',
  authorizationCode: '',
  brand: '',
  cardHolder: '',
  installmentType: 'INSTALLMENT_NONE',
  installments: 0,
  label: '',
  mError: [
    { mErrorCode: 'GENERIC_ERROR', mErrorDescription: 'Cancelado', mErrorType: 'WARNING', mPOS7ErrorCode: -2101 },
  ],
  product: 'CREDIT',
  receiptList: [],
  responseCode: 0,
  result: 'DENIED',
  time: 'Dec 7, 2026 6:47:15 PM',
  transactionID: '',
};

/** Débito negado pelo autorizador (07/12/2026): mesmo formato do crédito, com `product: "DEBIT"` e código 12. */
export const X990_DEBIT_HOST_DENIED = {
  aid: 'A0000000041010D07612',
  amount: '000000000500',
  authorizationCode: '',
  brand: 'MASTERCARD',
  cardHolder: '',
  displayMessage: '012\nTRANS INVALIDA\n',
  installments: 0,
  label: 'Debito',
  mError: [null],
  product: 'DEBIT',
  receiptList: [],
  responseCode: 12,
  result: 'DENIED',
  time: 'Dec 7, 2026 6:45:54 PM',
  transactionID: '000000000000',
};

/** Cobrança com a maquineta sem rede (08/12/2026, Wi‑Fi desligado durante a venda): -2140, sem comprovante. */
export const X990_NO_NETWORK = {
  aid: 'A0000000041010D07613',
  amount: '000000009125',
  authorizationCode: '',
  brand: 'MASTERCARD',
  cardHolder: '',
  installmentType: 'INSTALLMENT_NONE',
  installments: 0,
  label: 'Credito',
  mError: [
    {
      mErrorCode: 'GENERIC_ERROR',
      mErrorDescription: 'Sem conexão celular.\rTente novamente.',
      mErrorType: 'WARNING',
      mPOS7ErrorCode: -2140,
    },
  ],
  product: 'CREDIT',
  receiptList: [],
  responseCode: 0,
  result: 'DENIED',
  time: 'Dec 8, 2026 11:32:45 AM',
  transactionID: '',
};

/** Estorno negado pelo autorizador (07/12/2026): DENIED + responseCode 91, `mError: [null]` e sem comprovante. */
export const X990_REFUND_HOST_DENIED = {
  aid: 'A0000000041010D07613',
  amount: '000000001200',
  authorizationCode: '',
  brand: 'MASTERCARD',
  cardHolder: '',
  displayMessage: '091\nREFAZER TRANSACAO\n',
  installments: 0,
  label: 'Credito',
  mError: [null],
  receiptList: [],
  responseCode: 91,
  result: 'DENIED',
  time: 'Dec 7, 2026 6:29:30 PM',
  transactionID: '000000000000',
};

/** Estorno aprovado da venda X990_SALE_APPROVED: AUT/TID/NSU/RRN são do cancelamento; a venda está em "RRN ORIGINAL". */
export const X990_REFUND_APPROVED = {
  aid: 'A0000000041010D07613',
  amount: '000000001200',
  authorizationCode: '590394',
  brand: 'MASTERCARD',
  cardHolder: '',
  displayMessage: 'APROVADA\n',
  installments: 0,
  label: 'Credito',
  mError: [null],
  receiptList: [
    receipt([
      '                                        ',
      '         Via do Estabelecimento         ',
      '                                        ',
      'O BOTICARIO                             ',
      'GUARULHOS SP                            ',
      'CPF: 10.738.610/0001-40      AUT: 590394',
      'TERM: 20168416         TID: 201pp8jq2mi8',
      'EC: 100379120001       RRN: 473099900016',
      'NSU: 717846                             ',
      '                                        ',
      'MASTERCARD Cancelamento                 ',
      '                                        ',
      '07/12/26 17:45:31       ************1234',
      '\t\u000bVALOR: R$  12,00                      ',
      '                                        ',
      'RRN ORIGINAL:  417199900171             ',
      'DATA ORIGINAL: 07/12/2026               ',
      '                                        ',
      '            ESTORNO EFETUADO            ',
    ]),
  ],
  responseCode: 0,
  result: 'APPROVED',
  time: 'Dec 7, 2026 5:45:31 PM',
  transactionID: '201pp8jq2mi8',
};

/** Mesmo estorno, com o RRN ORIGINAL trocado (operador escolheu outra venda de mesmo valor). */
export function refundWithOriginalRrn(rrn: string) {
  return {
    ...X990_REFUND_APPROVED,
    receiptList: X990_REFUND_APPROVED.receiptList.map(r => ({
      ...r,
      lines: r.lines.map(l => (l.startsWith('RRN ORIGINAL') ? line(`RRN ORIGINAL:  ${rrn}`) : l)),
    })),
  };
}

/** Estorno aprovado de uma venda de R$ 1.234,56 (07/12/2026): `amount` em centavos e "1.234,56" no comprovante. */
export function refundAboveThousand(originalRrn: string) {
  const base = refundWithOriginalRrn(originalRrn);
  return {
    ...base,
    amount: '000000123456',
    receiptList: base.receiptList.map(r => ({
      ...r,
      lines: r.lines.map(l => (l.includes('VALOR:') ? line('\t\u000bVALOR: R$  1.234,56') : l)),
    })),
  };
}
