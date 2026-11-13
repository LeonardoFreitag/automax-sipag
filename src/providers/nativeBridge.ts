import { AppState, DeviceEventEmitter, NativeModules } from 'react-native';
import { appLog } from '../utils/appLog';

export type SdkModuleName = 'SipagApiX990' | 'SipagPos7';

/** Interface comum dos dois módulos nativos (ver android/.../sipag/*Module.kt). */
export interface SipagSdkModule {
  /** Resolve quando a lib aceitou o pedido; o desfecho chega pelo evento SipagTransactionResult. */
  startTransaction(request: Record<string, unknown>): Promise<void>;
  getLastTransaction(): Promise<string | null>;
  getLibVersion(): Promise<string | null>;
  isAvailable(): Promise<boolean>;
  describeSdk(): Promise<string>;
}

export interface TransactionEvent {
  requestId: string;
  /** JSON cru (X990: resultData; P2: ParamOut serializado). */
  raw?: string;
  error?: string;
}

/** Retorno cru da lib; a normalização é feita por cada provider. */
export type NativeOutcome = { kind: 'raw'; raw: string } | { kind: 'no_response'; reason: string };

export const TRANSACTION_EVENT = 'SipagTransactionResult';

export class NativeUnavailableError extends Error {}

export function getNativeModule(name: SdkModuleName): SipagSdkModule {
  const mod = (NativeModules as Record<string, SipagSdkModule | undefined>)[name];
  if (!mod) throw new NativeUnavailableError(`Módulo nativo ${name} não encontrado neste build`);
  return mod;
}

/** Sem retorno da lib em 10 min = trata como órfão (consulta a última transação). */
export const SDK_WATCHDOG_MS = 10 * 60 * 1000;
/** Retorno já recebido: espera no máximo isto pela volta ao primeiro plano. */
export const FOREGROUND_GRACE_MS = 15000;

let lastSdkReturnAt = 0;
export function getLastSdkReturnAt(): number {
  return lastSdkReturnAt;
}

/**
 * Doc Sipag: a resposta (por arquivo, na X990) pode chegar antes de o app de
 * pagamento sair da tela. Só concluímos quando o nosso app volta a `active`
 * — ou após `maxMs`, para não travar se o retorno ao foreground nunca vier.
 */
export function waitForForeground(maxMs = FOREGROUND_GRACE_MS): Promise<'active' | 'timeout'> {
  if (AppState.currentState === 'active') return Promise.resolve('active');
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      sub.remove();
      resolve('timeout');
    }, maxMs);
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') {
        clearTimeout(timer);
        sub.remove();
        resolve('active');
      }
    });
  });
}

function errorRaw(message: string): string {
  return JSON.stringify({ mError: message, nativeError: message });
}

export async function runNativeTransaction(
  moduleName: SdkModuleName,
  request: Record<string, unknown>,
  signal: AbortSignal,
  watchdogMs = SDK_WATCHDOG_MS,
): Promise<NativeOutcome> {
  let mod: SipagSdkModule;
  try {
    mod = getNativeModule(moduleName);
  } catch (error) {
    return { kind: 'raw', raw: errorRaw(String((error as Error).message)) };
  }

  const requestId = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

  const eventPromise = new Promise<NativeOutcome>(resolve => {
    let done = false;
    const finish = (outcome: NativeOutcome) => {
      if (done) return;
      done = true;
      sub.remove();
      clearTimeout(watchdog);
      signal.removeEventListener('abort', onAbort);
      resolve(outcome);
    };
    const sub = DeviceEventEmitter.addListener(TRANSACTION_EVENT, (event: TransactionEvent) => {
      if (event?.requestId !== requestId) return;
      lastSdkReturnAt = Date.now();
      appLog('SDK_IN', `${moduleName} retorno`, { requestId, raw: event.raw, error: event.error });
      finish({ kind: 'raw', raw: event.error ? errorRaw(event.error) : event.raw ?? '{}' });
    });
    const watchdog = setTimeout(
      () =>
        finish({ kind: 'no_response', reason: `Sem retorno da lib Sipag em ${Math.round(watchdogMs / 60000)} min` }),
      watchdogMs,
    );
    const onAbort = () => finish({ kind: 'no_response', reason: 'Espera interrompida pelo operador' });
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort);
  });

  appLog('SDK_OUT', `${moduleName}.startTransaction`, { requestId, ...request });
  try {
    await mod.startTransaction({ ...request, requestId });
  } catch (error) {
    const message = `Falha ao acionar a lib Sipag: ${(error as Error)?.message ?? String(error)}`;
    appLog('ERROR', message);
    DeviceEventEmitter.emit(TRANSACTION_EVENT, { requestId, error: message });
  }

  const outcome = await eventPromise;
  if (outcome.kind === 'raw') {
    const fg = await waitForForeground();
    appLog('APPSTATE', `fim da tela Sipag: ${fg}`);
  }
  return outcome;
}
