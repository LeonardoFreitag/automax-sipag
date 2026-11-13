import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';
import { getAuthSession, saveAuthSession, clearAuthSession } from '../storage/authStorage';
import { getConfig } from '../storage/configStorage';
import { appLog } from '../utils/appLog';

/**
 * Cliente HTTP único. `baseURL` é resolvido a cada chamada a partir da Config
 * (pode mudar quando o técnico edita a URL), por isso não é fixado aqui.
 */
export const api = axios.create({ timeout: 15000 });

export function sessionKey(apiBaseUrl: string, userEmail: string): string {
  return `${apiBaseUrl}|${userEmail.toLowerCase()}`;
}

api.interceptors.request.use(async (config: InternalAxiosRequestConfig) => {
  const appConfig = await getConfig();
  config.baseURL = appConfig.apiBaseUrl;
  const session = await getAuthSession();
  if (session?.token) {
    config.headers.set('Authorization', `Bearer ${session.token}`);
  }
  return config;
});

let refreshInFlight: Promise<string | null> | null = null;
/** Injetado pelo authApi para evitar import circular (refresh falhou → login completo). */
let reloginHandler: (() => Promise<boolean>) | null = null;

export function setReloginHandler(handler: () => Promise<boolean>): void {
  reloginHandler = handler;
}

async function refreshAccessToken(): Promise<string | null> {
  const appConfig = await getConfig();
  const session = await getAuthSession();
  if (session?.refreshToken) {
    try {
      const response = await axios.post(
        `${appConfig.apiBaseUrl}/users/sessions/refreshToken`,
        { refreshToken: session.refreshToken },
        { timeout: 15000 },
      );
      const { token, refreshToken } = response.data ?? {};
      if (token) {
        await saveAuthSession({ ...session, token, refreshToken: refreshToken ?? session.refreshToken });
        appLog('HTTP', 'POST /users/sessions/refreshToken 200');
        return token as string;
      }
    } catch (error) {
      appLog('HTTP', `POST /users/sessions/refreshToken falhou: ${describeHttpError(error)}`);
    }
  }
  await clearAuthSession();
  if (reloginHandler && (await reloginHandler())) {
    const renewed = await getAuthSession();
    return renewed?.token ?? null;
  }
  return null;
}

/** Polling e PATCH podem tomar 401 juntos: uma renovação só. */
export function refreshAccessTokenOnce(): Promise<string | null> {
  if (!refreshInFlight) {
    refreshInFlight = refreshAccessToken().finally(() => {
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

api.interceptors.response.use(
  response => {
    appLog('HTTP', `${response.config.method?.toUpperCase()} ${response.config.url} ${response.status}`);
    return response;
  },
  async (error: AxiosError) => {
    const original = error.config as (InternalAxiosRequestConfig & { _retried?: boolean }) | undefined;
    appLog('HTTP', `${original?.method?.toUpperCase()} ${original?.url} ${error.response?.status ?? 'SEM RESPOSTA'}`);
    if (error.response?.status === 401 && original && !original._retried) {
      original._retried = true;
      const newToken = await refreshAccessTokenOnce();
      if (newToken) {
        original.headers.set('Authorization', `Bearer ${newToken}`);
        return api(original);
      }
    }
    return Promise.reject(error);
  },
);

export function isNetworkError(error: unknown): boolean {
  return axios.isAxiosError(error) && !error.response;
}

export function httpStatusOf(error: unknown): number | undefined {
  return axios.isAxiosError(error) ? error.response?.status : undefined;
}

/** Status + mensagem do servidor (inclui detalhe do celebrate/Joi em `validation`). */
export function describeHttpError(error: unknown): string {
  if (axios.isAxiosError(error) && error.response) {
    const data = error.response.data as
      | { message?: string; validation?: Record<string, { message?: string }> }
      | undefined;
    const validation = data?.validation
      ? Object.values(data.validation)
          .map(v => v?.message)
          .filter(Boolean)
          .join('; ')
      : undefined;
    const detail = validation || data?.message;
    return `HTTP ${error.response.status}${detail ? ` — ${detail}` : ''}`;
  }
  if (axios.isAxiosError(error)) {
    return error.code === 'ECONNABORTED' ? 'Tempo esgotado' : error.message;
  }
  return String(error);
}
