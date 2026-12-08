/** Utilitários para ler o JSON cru das libs Sipag, tolerantes a variação de nome/caixa. */
export type Raw = Record<string, unknown>;

export function parseRaw(raw: unknown): Raw {
  if (!raw) return {};
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? unwrap(parsed as Raw) : {};
    } catch {
      return {};
    }
  }
  return typeof raw === 'object' ? unwrap(raw as Raw) : {};
}

/** A lib X990 às vezes embrulha em { resultData: {...} } ou { data: {...} }. */
function unwrap(obj: Raw): Raw {
  for (const key of ['resultData', 'ResultData', 'data', 'paramOut']) {
    const inner = obj[key];
    if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
      return { ...obj, ...(inner as Raw) };
    }
    if (typeof inner === 'string' && inner.trim().startsWith('{')) {
      try {
        return { ...obj, ...(JSON.parse(inner) as Raw) };
      } catch {
        /* segue */
      }
    }
  }
  return obj;
}

export function pick(raw: Raw, keys: string[]): unknown {
  const lower = new Map(Object.keys(raw).map(k => [k.toLowerCase(), k]));
  for (const key of keys) {
    const real = lower.get(key.toLowerCase());
    if (real !== undefined) {
      const v = raw[real];
      if (v !== undefined && v !== null && v !== '') return v;
    }
  }
  return undefined;
}

export function pickString(raw: Raw, keys: string[]): string | undefined {
  const v = pick(raw, keys);
  if (v === undefined) return undefined;
  const s = String(v).trim();
  return s && s.toLowerCase() !== 'null' ? s : undefined;
}

export function pickInt(raw: Raw, keys: string[]): number | undefined {
  const v = pick(raw, keys);
  if (v === undefined) return undefined;
  const n = typeof v === 'number' ? v : parseInt(String(v).trim(), 10);
  return Number.isFinite(n) ? n : undefined;
}

/** Texto de um item de erro: string crua ou objeto da Pos7Lib ({ mErrorCode, mErrorDescription, … }). */
function errorItemText(item: unknown): string {
  if (item == null) return '';
  if (typeof item === 'string') return item.replace(/\s+/g, ' ').trim();
  if (typeof item === 'object') {
    const described = pickString(item as Raw, ['mErrorDescription', 'errorDescription', 'description', 'message']);
    if (described) return described.replace(/\s+/g, ' ').trim();
    return JSON.stringify(item);
  }
  return String(item).trim();
}

/**
 * Como pickString, mas aceita lista e objeto. O `mError` da X990 é uma lista de
 * objetos da Pos7Lib; o texto útil ao operador é o `mErrorDescription` (que vem
 * com quebras de linha, ex.: "Transação negada,\rtente novamente."). Lista vazia → undefined.
 */
export function pickText(raw: Raw, keys: string[]): string | undefined {
  const v = pick(raw, keys);
  if (v === undefined) return undefined;
  if (Array.isArray(v)) {
    const parts = v.map(errorItemText).filter(Boolean);
    return parts.length ? parts.join('; ') : undefined;
  }
  if (typeof v === 'object') return errorItemText(v) || undefined;
  const s = String(v).trim();
  return s && s.toLowerCase() !== 'null' ? s : undefined;
}

/** Só os 4 últimos dígitos (o contrato proíbe mais). */
export function last4(pan: string | undefined): string | undefined {
  if (!pan) return undefined;
  const digits = pan.replace(/\D/g, '');
  return digits.length >= 4 ? digits.slice(-4) : undefined;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/**
 * "26/10/2026 14:30:05", "2026-10-26T14:30:05", "20261026143005", epoch s/ms e
 * "Dec 7, 2026 11:23:13 AM" (formato real do `time` da X990 — Date do Gson) → epoch ms.
 */
export function parseLibTime(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'number') return value < 1e12 ? value * 1000 : value;
  const s = String(value).trim();
  // X990: "Dec 7, 2026 11:23:13 AM" (alguns Androids usam espaço estreito antes de AM/PM).
  const en = s.match(/^([A-Za-z]{3})[a-z]*\.? (\d{1,2}), (\d{4}),? (\d{1,2}):(\d{2}):(\d{2})\s*([AP]M)?$/i);
  if (en) {
    const month = MONTHS.indexOf(en[1].toLowerCase());
    if (month >= 0) {
      let hour = +en[4];
      const meridiem = en[7]?.toUpperCase();
      if (meridiem === 'PM' && hour < 12) hour += 12;
      if (meridiem === 'AM' && hour === 12) hour = 0;
      return new Date(+en[3], month, +en[2], hour, +en[5], +en[6]).getTime();
    }
  }
  let m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (m) return new Date(+m[3], +m[2] - 1, +m[1], +m[4], +m[5], +(m[6] ?? 0)).getTime();
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0)).getTime();
  m = s.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
  // POS7 (getResTime): "AAMMDDhhmmss".
  m = s.match(/^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/);
  if (m && +m[2] >= 1 && +m[2] <= 12 && +m[3] >= 1 && +m[3] <= 31 && +m[4] < 24 && +m[5] < 60) {
    return new Date(2000 + +m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
  }
  if (/^\d{10,13}$/.test(s)) {
    const n = parseInt(s, 10);
    return n < 1e12 ? n * 1000 : n;
  }
  return undefined;
}

const CANCEL_PATTERN = /cancel|abort|desist|interromp|tempo esgotado|timeout|time out|expir/i;

export function looksCanceled(...texts: (string | undefined)[]): boolean {
  return texts.some(t => !!t && CANCEL_PATTERN.test(t));
}
