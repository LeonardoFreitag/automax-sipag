/**
 * Formatação de valores sem `Intl.NumberFormat` (dados ICU do Hermes no
 * terminal não são garantidos — mesma decisão do AutoMaxStonePOS).
 */
function splitCents(amountCents: number): { negative: boolean; integer: number; cents: number } {
  const negative = amountCents < 0;
  const total = Math.round(Math.abs(amountCents));
  return { negative, integer: Math.floor(total / 100), cents: total % 100 };
}

/** 123456 → "R$ 1.234,56" (tela). */
export function formatCentsToBRL(amountCents: number): string {
  const { negative, integer, cents } = splitCents(amountCents);
  const withDots = String(integer).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${negative ? '-' : ''}R$ ${withDots},${String(cents).padStart(2, '0')}`;
}

/**
 * 123456 → "1234,56" — formato do campo `amount` do TransactionData da API X990.
 * Vírgula decimal e SEM separador de milhar (a lib repassa a string crua ao app
 * Sipag). Conferido no X990 Pro (07/12/2026): "1234,56" aparece como
 * "R$ 1234,56" na tela de cobrança e volta como amount "000000123456".
 */
export function centsToSipagAmount(amountCents: number, thousands = false): string {
  const { integer, cents } = splitCents(amountCents);
  const intPart = thousands ? String(integer).replace(/\B(?=(\d{3})+(?!\d))/g, '.') : String(integer);
  return `${intPart},${String(cents).padStart(2, '0')}`;
}

/** Converte valores devolvidos pela lib ("1.234,56", "1234.56", "123456", 1234.56) para centavos. */
export function parseSipagAmountToCents(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  if (typeof value === 'number') {
    return Number.isInteger(value) ? value : Math.round(value * 100);
  }
  const s = String(value).trim();
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  if (/,\d{1,2}$/.test(s)) return Math.round(parseFloat(s.replace(/\./g, '').replace(',', '.')) * 100);
  if (/\.\d{1,2}$/.test(s)) return Math.round(parseFloat(s.replace(/,/g, '')) * 100);
  return undefined;
}
