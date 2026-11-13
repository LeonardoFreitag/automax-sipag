import { centsToSipagAmount, formatCentsToBRL, parseSipagAmountToCents } from '../src/utils/currency';
import { partnerIdFromOrderId } from '../src/utils/partnerId';
import { redact } from '../src/utils/appLog';

describe('currency', () => {
  it('formata BRL e o amount da X990', () => {
    expect(formatCentsToBRL(123456)).toBe('R$ 1.234,56');
    expect(formatCentsToBRL(5)).toBe('R$ 0,05');
    expect(centsToSipagAmount(1000)).toBe('10,00');
    expect(centsToSipagAmount(123456)).toBe('1.234,56');
    expect(centsToSipagAmount(123456, false)).toBe('1234,56');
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
