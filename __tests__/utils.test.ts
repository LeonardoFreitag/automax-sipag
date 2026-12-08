import { centsToSipagAmount, formatCentsToBRL, parseSipagAmountToCents } from '../src/utils/currency';
import { partnerIdFromOrderId } from '../src/utils/partnerId';
import { redact } from '../src/utils/appLog';

describe('currency', () => {
  it('formata BRL e o amount da X990', () => {
    expect(formatCentsToBRL(123456)).toBe('R$ 1.234,56');
    expect(formatCentsToBRL(5)).toBe('R$ 0,05');
    expect(centsToSipagAmount(1000)).toBe('10,00');
    expect(centsToSipagAmount(123456)).toBe('1234,56');
    expect(centsToSipagAmount(123456, true)).toBe('1.234,56');
  });
  it('lê valores devolvidos pela lib', () => {
    expect(parseSipagAmountToCents('1.234,56')).toBe(123456);
    expect(parseSipagAmountToCents('10,00')).toBe(1000);
    expect(parseSipagAmountToCents('159.90')).toBe(15990);
    expect(parseSipagAmountToCents('15990')).toBe(15990);
    expect(parseSipagAmountToCents(15990)).toBe(15990);
    expect(parseSipagAmountToCents('')).toBeUndefined();
  });
});

describe('partnerId', () => {
  it('é determinístico, positivo e cabe em Int', () => {
    const a = partnerIdFromOrderId('8f1c2a3b-0000-4000-8000-000000000001');
    expect(a).toBe(partnerIdFromOrderId('8f1c2a3b-0000-4000-8000-000000000001'));
    expect(a).toBeGreaterThan(0);
    expect(a).toBeLessThanOrEqual(0x7fffffff);
    expect(a).not.toBe(partnerIdFromOrderId('8f1c2a3b-0000-4000-8000-000000000002'));
  });
});

describe('appLog.redact', () => {
  it('remove segredos', () => {
    expect(redact({ email: 'a@b', password: 'x', nested: { token: 't', ok: 1 } })).toEqual({
      email: '***',
      password: '***',
      nested: { token: '***', ok: 1 },
    });
  });
});

describe('parseLibTime — formato do X990', () => {
  const { parseLibTime } = require('../src/providers/rawUtils');
  it('"Dec 7, 2026 11:23:13 AM" e variações de AM/PM', () => {
    expect(parseLibTime('Dec 7, 2026 11:23:13 AM')).toBe(new Date(2026, 11, 7, 11, 23, 13).getTime());
    expect(parseLibTime('Dec 7, 2026 1:05:09 PM')).toBe(new Date(2026, 11, 7, 13, 5, 9).getTime());
    expect(parseLibTime('Jan 15, 2027 12:00:00 AM')).toBe(new Date(2027, 0, 15, 0, 0, 0).getTime());
    expect(parseLibTime('Dec 7, 2026 12:30:00 PM')).toBe(new Date(2026, 11, 7, 12, 30, 0).getTime());
    expect(parseLibTime('Xyz 7, 2026 11:23:13 AM')).toBeUndefined();
  });
});

describe('appLog.redact — dados do portador', () => {
  const { FAKE_CARDHOLDER, X990_DENIED, X990_REFUND_APPROVED } =
    require('./support/x990Fixtures') as typeof import('./support/x990Fixtures');
  const logged = (data: unknown) => JSON.stringify(redact(data));

  it('mascara cardHolder dentro do retorno cru que chega como texto JSON', () => {
    const out = logged({ requestId: 'r1', raw: JSON.stringify(X990_DENIED) });
    expect(out).not.toMatch(/PORTADOR|FULANO/);
    const raw = JSON.parse((redact({ raw: JSON.stringify(X990_DENIED) }) as { raw: string }).raw);
    expect(raw).toMatchObject({
      cardHolder: '***',
      result: 'DENIED',
      amount: '000000001000',
      authorizationCode: '924286',
      transactionID: '000000000000',
      responseCode: 0,
    });
    expect(raw.mError[0].mPOS7ErrorCode).toBe(-2110);
  });

  it('apaga o nome também das linhas do comprovante, inteiro ou em partes', () => {
    const withName = {
      ...X990_REFUND_APPROVED,
      cardHolder: FAKE_CARDHOLDER,
      receiptList: [
        {
          lines: [
            'NSU: 717846                             ',
            `PORTADOR: ${FAKE_CARDHOLDER}`,
            'FULANO TESTE PORTADOR',
            'RRN ORIGINAL:  417199900171             ',
            '07/12/26 17:45:31       ************1234',
          ],
        },
      ],
    };
    const out = logged({ raw: JSON.stringify(withName) });
    expect(out).not.toMatch(/FULANO/i);
    expect(out).not.toMatch(/PORTADOR\/|TESTE PORTADOR/i);
    // O que serve ao diagnóstico continua lá.
    expect(out).toMatch(/NSU: 717846/);
    expect(out).toMatch(/RRN ORIGINAL: {2}417199900171/);
    expect(out).toMatch(/\*{12}1234/);
    expect(out).toMatch(/590394/);
    expect(out).toMatch(/201pp8jq2mi8/);
  });

  it('trilha some e o número do cartão fica só com o final', () => {
    const pos7 = {
      resTrack2: '5000000000001234=30121010000000000000',
      track2: ';5000000000001234=3012?',
      resCardholder: 'FULANO TESTE',
      pan: '5000000000001234',
      maskedPan: '500000******1234',
      resAuthorization: '123456',
      resRrn: '417199900171',
    };
    expect(redact({ nested: { deep: [pos7] } })).toEqual({
      nested: {
        deep: [
          {
            resTrack2: '***',
            track2: '***',
            resCardholder: '***',
            pan: '****1234',
            maskedPan: '****1234',
            resAuthorization: '123456',
            resRrn: '417199900171',
          },
        ],
      },
    });
  });

  it('mantém vazios, não mexe em texto que não é JSON e não muda o objeto original', () => {
    const data = { cardHolder: '', raw: 'Atributo PackageName é obrigatório', n: 1, list: [null, 'x'] };
    expect(redact(data)).toEqual(data);
    const original = { raw: JSON.stringify(X990_DENIED) };
    redact(original);
    expect(original.raw).toContain(FAKE_CARDHOLDER);
  });
});

describe('espelho do log no logcat (modo debug)', () => {
  const g = global as unknown as { __DEV__: boolean };
  let spy: jest.SpyInstance;
  beforeEach(() => {
    g.__DEV__ = false;
    spy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => {
    g.__DEV__ = true;
    spy.mockRestore();
    require('../src/utils/appLog').setLogcatMirror(false);
  });

  it('release com modo debug desligado não escreve no logcat; ligado escreve a linha já mascarada', () => {
    const { appLog, setLogcatMirror } = require('../src/utils/appLog');
    appLog('HTTP', 'linha sem espelho');
    expect(spy).not.toHaveBeenCalled();
    setLogcatMirror(true);
    appLog('SDK_IN', 'retorno', { cardHolder: 'PORTADOR/FULANO TESTE', userPassword: 'segredo', nsu: '717844' });
    expect(spy).toHaveBeenCalledTimes(1);
    const line = String(spy.mock.calls[0][0]);
    expect(line).toContain('717844');
    expect(line).not.toContain('FULANO');
    expect(line).not.toContain('segredo');
  });
});
