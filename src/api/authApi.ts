import axios from 'axios';
import { clearAuthSession, getAuthSession, saveAuthSession } from '../storage/authStorage';
import { AppConfig, getConfig } from '../storage/configStorage';
import { appLog } from '../utils/appLog';
import { describeHttpError, sessionKey, setReloginHandler } from './httpClient';
import { withLoginRetry } from './loginRetry';

interface LoginResponse {
  token: string;
  refreshToken: string;
  user?: { customerId?: string };
}

export interface LoginResult {
  ok: boolean;
  error?: string;
  customerId?: string;
}

/** POST /users/sessions com a config informada (sem gravar nada) — usado também pelo "Testar conexão". */
export async function requestLogin(config: Pick<AppConfig, 'apiBaseUrl' | 'userEmail' | 'userPassword'>) {
  const response = await withLoginRetry(
    () =>
      axios.post<LoginResponse>(
        `${config.apiBaseUrl}/users/sessions`,
        { email: config.userEmail, password: config.userPassword },
        { timeout: 15000 },
      ),
    {
      onRetry: (status, next, attempts) =>
        appLog('HTTP', `POST /users/sessions ${status} — falha passageira da API; tentativa ${next} de ${attempts}`),
    },
  );
  return response.data;
}

function describeLoginError(error: unknown): string {
  if (axios.isAxiosError(error) && !error.response) {
    return error.code === 'ECONNABORTED'
      ? 'Tempo esgotado ao conectar à API (verifique a URL e a rede)'
      : `Sem resposta da API (${error.message}) — confira a URL e a conexão`;
  }
  return describeHttpError(error);
}

export async function login(): Promise<LoginResult> {
  const config = await getConfig();
  if (!config.apiBaseUrl || !config.userEmail || !config.userPassword) {
    return { ok: false, error: 'Preencha URL da API, e-mail e senha em Configuração' };
  }
  try {
    const data = await requestLogin(config);
    if (!data?.token) {
      return { ok: false, error: 'Resposta de login sem token' };
    }
    await saveAuthSession({
      token: data.token,
      refreshToken: data.refreshToken,
      customerId: data.user?.customerId,
      boundTo: sessionKey(config.apiBaseUrl, config.userEmail),
    });
    appLog('HTTP', 'POST /users/sessions 200');
    return { ok: true, customerId: data.user?.customerId };
  } catch (error) {
    await clearAuthSession();
    const message = describeLoginError(error);
    appLog('HTTP', `POST /users/sessions falhou: ${message}`);
    return { ok: false, error: message };
  }
}

/** Sessão válida para a config atual? Senão, faz login. */
export async function ensureSession(): Promise<LoginResult> {
  const config = await getConfig();
  const session = await getAuthSession();
  if (session?.token && session.boundTo === sessionKey(config.apiBaseUrl, config.userEmail)) {
    return { ok: true, customerId: session.customerId };
  }
  return login();
}

export async function testConnection(
  config: Pick<AppConfig, 'apiBaseUrl' | 'userEmail' | 'userPassword'>,
): Promise<LoginResult> {
  try {
    const data = await requestLogin(config);
    return data?.token
      ? { ok: true, customerId: data.user?.customerId }
      : { ok: false, error: 'Resposta de login sem token' };
  } catch (error) {
    return { ok: false, error: describeLoginError(error) };
  }
}

setReloginHandler(async () => (await login()).ok);
