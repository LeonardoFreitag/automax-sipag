import AsyncStorage from '@react-native-async-storage/async-storage';
import { STORAGE_KEYS } from './keys';

export interface AuthSession {
  token: string;
  refreshToken: string;
  customerId?: string;
  /** URL + e-mail que geraram a sessão: mudou a config, a sessão não vale mais. */
  boundTo: string;
}

export async function getAuthSession(): Promise<AuthSession | null> {
  const raw = await AsyncStorage.getItem(STORAGE_KEYS.AUTH_SESSION);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as AuthSession;
  } catch {
    return null;
  }
}

export async function saveAuthSession(session: AuthSession): Promise<void> {
  await AsyncStorage.setItem(STORAGE_KEYS.AUTH_SESSION, JSON.stringify(session));
}

export async function clearAuthSession(): Promise<void> {
  await AsyncStorage.removeItem(STORAGE_KEYS.AUTH_SESSION);
}
