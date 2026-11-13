import AsyncStorage from '@react-native-async-storage/async-storage';
import { STORAGE_KEYS } from './keys';

export type ProviderChoice = 'auto' | 'pos7' | 'apix990' | 'simulado';

export interface AppConfig {
  apiBaseUrl: string;
  userEmail: string;
  userPassword: string;
  /** Texto livre, igual ao "Terminal ID" da aba SmartPOS Sipag do PDV (ex.: CAIXA01). */
  terminalId: string;
  pollIntervalMs: number;
  provider: ProviderChoice;
  /** PIN local de técnico que protege a tela de Configuração. */
  adminPin: string;
  debugMode: boolean;
}

export const DEFAULT_CONFIG: AppConfig = {
  apiBaseUrl: 'https://automax.htcode.net',
  userEmail: '',
  userPassword: '',
  terminalId: '',
  pollIntervalMs: 2000,
  provider: 'auto',
  adminPin: '1234',
  debugMode: false,
};

export function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export async function getConfig(): Promise<AppConfig> {
  const raw = await AsyncStorage.getItem(STORAGE_KEYS.APP_CONFIG);
  if (!raw) return DEFAULT_CONFIG;
  try {
    return { ...DEFAULT_CONFIG, ...(JSON.parse(raw) as Partial<AppConfig>) };
  } catch {
    return DEFAULT_CONFIG;
  }
}

export async function saveConfig(config: AppConfig): Promise<void> {
  const clean: AppConfig = {
    ...config,
    apiBaseUrl: normalizeBaseUrl(config.apiBaseUrl),
    terminalId: config.terminalId.trim(),
    userEmail: config.userEmail.trim(),
    pollIntervalMs: Math.min(Math.max(Math.round(config.pollIntervalMs) || 2000, 1000), 30000),
  };
  await AsyncStorage.setItem(STORAGE_KEYS.APP_CONFIG, JSON.stringify(clean));
}

export function isConfigComplete(config: AppConfig): boolean {
  return Boolean(config.apiBaseUrl && config.userEmail && config.userPassword && config.terminalId);
}
