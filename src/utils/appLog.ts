import AsyncStorage from '@react-native-async-storage/async-storage';
import { STORAGE_KEYS } from '../storage/keys';

/**
 * Log local rotativo (persistido no AsyncStorage). Nunca registrar senha,
 * token ou e-mail: `redact` remove as chaves sensíveis conhecidas.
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

export function redact(value: unknown, depth = 0): unknown {
  if (depth > 4 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(v => redact(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = SENSITIVE_KEYS.test(k) ? '***' : redact(v, depth + 1);
  }
  return out;
}

function timestamp(): string {
  const d = new Date();
  const p = (n: number, l = 2) => String(n).padStart(l, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(
    d.getSeconds(),
  )}.${p(d.getMilliseconds(), 3)}`;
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
  if (__DEV__) {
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
