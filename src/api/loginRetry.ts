/**
 * Repetição do login em falha passageira da API (5xx).
 * A automax-api devolve 500 quando o mesmo usuário faz dois logins no mesmo segundo
 * (PDV e maquineta usam o mesmo usuário); por isso a espera entre tentativas passa de 1 s.
 * Credencial inválida (4xx) e falta de rede não são repetidas aqui.
 */
export const LOGIN_ATTEMPTS = 3;
export const LOGIN_RETRY_BASE_MS = 1200;

export interface LoginRetryOptions {
  attempts?: number;
  sleep?: (ms: number) => Promise<void>;
  /** Espera antes da tentativa `next` (2, 3...); padrão 1,2 s × nº da repetição + até 400 ms aleatórios. */
  delayMs?: (next: number) => number;
  onRetry?: (status: number, next: number, attempts: number) => void;
}

function serverErrorStatus(error: unknown): number | undefined {
  const status = (error as { response?: { status?: unknown } } | null)?.response?.status;
  return typeof status === 'number' && status >= 500 && status <= 599 ? status : undefined;
}

const defaultSleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const defaultDelay = (next: number) => LOGIN_RETRY_BASE_MS * (next - 1) + Math.floor(Math.random() * 400);

export async function withLoginRetry<T>(request: () => Promise<T>, options: LoginRetryOptions = {}): Promise<T> {
  const attempts = options.attempts ?? LOGIN_ATTEMPTS;
  const sleep = options.sleep ?? defaultSleep;
  const delayMs = options.delayMs ?? defaultDelay;
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await request();
    } catch (error) {
      const status = serverErrorStatus(error);
      if (status === undefined || attempt >= attempts) throw error;
      options.onRetry?.(status, attempt + 1, attempts);
      await sleep(delayMs(attempt + 1));
    }
  }
}
