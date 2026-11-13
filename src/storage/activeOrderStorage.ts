import AsyncStorage from '@react-native-async-storage/async-storage';
import { STORAGE_KEYS } from './keys';
import type { ActiveOrder, LastOutcome } from '../types/activeOrder';

/**
 * Regra de ouro: o pedido ativo é gravado ANTES de acionar a lib Sipag e só é
 * apagado DEPOIS de o PATCH /result ser aceito (2xx ou 409). Enquanto existir,
 * nenhum pedido novo é retirado da fila.
 */
export async function getActiveOrder(): Promise<ActiveOrder | null> {
  const raw = await AsyncStorage.getItem(STORAGE_KEYS.ACTIVE_ORDER);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as ActiveOrder;
  } catch {
    return null;
  }
}

export async function saveActiveOrder(active: ActiveOrder): Promise<void> {
  await AsyncStorage.setItem(STORAGE_KEYS.ACTIVE_ORDER, JSON.stringify(active));
}

export async function clearActiveOrder(): Promise<void> {
  await AsyncStorage.removeItem(STORAGE_KEYS.ACTIVE_ORDER);
}

export async function getLastOutcome(): Promise<LastOutcome | null> {
  const raw = await AsyncStorage.getItem(STORAGE_KEYS.LAST_OUTCOME);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as LastOutcome;
  } catch {
    return null;
  }
}

export async function saveLastOutcome(outcome: LastOutcome): Promise<void> {
  await AsyncStorage.setItem(STORAGE_KEYS.LAST_OUTCOME, JSON.stringify(outcome));
}
