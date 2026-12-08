import AsyncStorage from '@react-native-async-storage/async-storage';
import { STORAGE_KEYS } from '../storage/keys';

/**
 * Log local rotativo (persistido no AsyncStorage). Nunca registrar senha,
 * token, e-mail, nome do portador ou trilha do cartão: tudo o que vai como
 * `data` passa por `redact`.
 */
export type LogTag =
  | 'BOOT'
  | 'HTTP'
  | 'ORDER'
  | 'SDK_OUT'
  | 'SDK_IN'
  | 'RESULT'
  | 'APPSTATE'
  | 'ORPHAN'
  | 'CONFIG'
  | 'ERROR';

const MAX_LINES = 2000;
const FLUSH_DELAY_MS = 1500;
const SENSITIVE_KEYS = /^(password|userPassword|senha|token|refreshToken|authorization|email|userEmail|adminPin)$/i;

let buffer: string[] | null = null;
let loading: Promise<void> | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;

async function ensureLoaded(): Promise<void> {
  if (buffer) return;
  if (!loading) {
    loading = AsyncStorage.getItem(STORAGE_KEYS.APP_LOG)
      .then(raw => {
        try {
          buffer = raw ? (JSON.parse(raw) as string[]) : [];
        } catch {
          buffer = [];
        }
      })
      .catch(() => {
        buffer = [];
      });
  }
  await loading;
}

function scheduleFlush(): void {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    AsyncStorage.setItem(STORAGE_KEYS.APP_LOG, JSON.stringify(buffer ?? [])).catch(() => undefined);
  }, FLUSH_DELAY_MS);
}

/** Nome do portador e trilhas do cartão, nos nomes usados pelas libs X990 (`cardHolder`) e POS7 (`resCardholder`, `resTrack2`). */
const CARDHOLDER_KEYS = /^(cardHolder|cardholderName|holderName|resCardholder|portador|nomePortador)$/i;
const TRACK_KEYS = /^(track[123]?|resTrack[123]?|trilha[123]?|trackData)$/i;
/** Número do cartão: fica só o final (4 dígitos). */
const PAN_KEYS = /^(pan|maskedPan|cardNumber|numeroCartao)$/i;
const MASK = '***';
const MAX_DEPTH = 8;

function maskPan(value: unknown): unknown {
  if (value === null || value === undefined || value === '') return value;
  const digits = String(value).replace(/\D/g, '');
  return digits.length >= 4 ? `****${digits.slice(-4)}` : MASK;
}

/** Texto que é um JSON embutido (o retorno cru da lib chega assim em `raw`)? Devolve o valor ou `undefined`. */
function parseEmbeddedJson(text: string): unknown {
  const trimmed = text.trim();
  if (!/^[{[]/.test(trimmed)) return undefined;
  try {
    const parsed = JSON.parse(trimmed);
    return parsed !== null && typeof parsed === 'object' ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** Junta os nomes de portador presentes no valor (em qualquer nível), para apagá-los também do texto livre. */
function collectCardholderNames(value: unknown, names: Set<string>, depth = 0): void {
  if (depth > MAX_DEPTH || value === null || value === undefined) return;
  if (typeof value === 'string') {
    const embedded = parseEmbeddedJson(value);
    if (embedded !== undefined) collectCardholderNames(embedded, names, depth + 1);
    return;
  }
  if (typeof value !== 'object') return;
  if (Array.isArray(value)) {
    value.forEach(v => collectCardholderNames(v, names, depth + 1));
    return;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (CARDHOLDER_KEYS.test(k) && typeof v === 'string') {
      const full = v.trim();
      if (full.length >= 3) {
        names.add(full);
        // "SOBRENOME/NOME DO MEIO": o comprovante pode trazer só uma das partes, ou na outra ordem.
        full
          .split(/[/\s]+/)
          .filter(part => part.length >= 3)
          .forEach(part => names.add(part));
      }
    } else {
      collectCardholderNames(v, names, depth + 1);
    }
  }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function scrubNames(text: string, names: string[]): string {
  let out = text;
  for (const name of names) out = out.replace(new RegExp(escapeRegExp(name), 'gi'), MASK);
  return out;
}

function redactValue(value: unknown, names: string[], depth: number): unknown {
  if (depth > MAX_DEPTH) return typeof value === 'object' && value !== null ? MASK : value;
  if (typeof value === 'string') {
    const embedded = parseEmbeddedJson(value);
    if (embedded !== undefined) return JSON.stringify(redactValue(embedded, names, depth + 1));
    return names.length ? scrubNames(value, names) : value;
  }
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(v => redactValue(v, names, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEYS.test(k) || CARDHOLDER_KEYS.test(k) || TRACK_KEYS.test(k)) {
      out[k] = v === '' || v === null || v === undefined ? v : MASK;
    } else if (PAN_KEYS.test(k)) {
      out[k] = maskPan(v);
    } else {
      out[k] = redactValue(v, names, depth + 1);
    }
  }
  return out;
}

/**
 * Tira do que vai para o log: segredos (senha, token, e-mail, PIN), nome do
 * portador e trilhas do cartão, em qualquer nível — inclusive dentro de um JSON
 * que chega como texto (o `raw` da lib) e dentro das linhas do comprovante, onde
 * o nome pode aparecer solto. O número do cartão fica só com os 4 últimos dígitos.
 * Resultado, códigos, valor, TID, NSU, RRN e AUT ficam como vieram.
 */
export function redact(value: unknown): unknown {
  const names = new Set<string>();
  collectCardholderNames(value, names);
  // Nomes mais longos primeiro, para o nome completo sair antes das partes.
  return redactValue(
    value,
    [...names].sort((a, b) => b.length - a.length),
    0,
  );
}

function timestamp(): string {
  const d = new Date();
  const p = (n: number, l = 2) => String(n).padStart(l, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(
    d.getSeconds(),
  )}.${p(d.getMilliseconds(), 3)}`;
}

let logcatMirror = false;

/** Modo debug da Configuração: espelha cada linha (já mascarada) no logcat também na APK release. */
export function setLogcatMirror(enabled: boolean): void {
  logcatMirror = enabled;
}

export function appLog(tag: LogTag, message: string, data?: unknown): void {
  let line = `${timestamp()} [${tag}] ${message}`;
  if (data !== undefined) {
    try {
      line += ` ${JSON.stringify(redact(data))}`;
    } catch {
      line += ' <dados não serializáveis>';
    }
  }
  if (__DEV__ || logcatMirror) {
    console.log(line);
  }
  ensureLoaded()
    .then(() => {
      buffer!.push(line);
      if (buffer!.length > MAX_LINES) buffer!.splice(0, buffer!.length - MAX_LINES);
      scheduleFlush();
    })
    .catch(() => undefined);
}

export async function getLogLines(): Promise<string[]> {
  await ensureLoaded();
  return [...(buffer ?? [])];
}

export async function getLogText(header: Record<string, string>): Promise<string> {
  const lines = await getLogLines();
  const head = Object.entries(header).map(([k, v]) => `${k}: ${v}`);
  return [...head, '---', ...lines].join('\n');
}

/** Despeja no logcat (tag ReactNativeJS) — `adb logcat -v time -s ReactNativeJS`. */
export async function dumpLogToConsole(header: Record<string, string>): Promise<number> {
  const text = await getLogText(header);
  const lines = text.split('\n');

  lines.forEach(l => console.log(`[SIPAGLOG] ${l}`));
  return lines.length;
}

export async function clearLog(): Promise<void> {
  buffer = [];
  await AsyncStorage.removeItem(STORAGE_KEYS.APP_LOG);
}
