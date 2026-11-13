import type { ProviderChoice } from '../storage/configStorage';
import type { DeviceInfo } from '../native/SipagHost';
import type { TerminalModel } from '../types/sipagPayment';
import { createApiX990Provider } from './apix990';
import { createPos7Provider } from './pos7';
import { createSimulatedProvider } from './simulated';
import type { PaymentProvider, ProviderId } from './types';

export interface ProviderSelection {
  providerId: ProviderId | null;
  terminalModel: TerminalModel;
}

/** Fabricante/modelo → família de SDK. Sunmi → POS7; Gertec/Ingenico/PAX → API X990. */
export function detectTerminal(device: Pick<DeviceInfo, 'manufacturer' | 'model' | 'brand'>): ProviderSelection {
  const maker = `${device.manufacturer} ${device.brand}`.toUpperCase();
  const model = device.model.toUpperCase().replace(/[\s_-]+/g, '');

  if (maker.includes('SUNMI')) return { providerId: 'pos7', terminalModel: 'P2' };
  if (maker.includes('GERTEC') || model.includes('X990')) {
    return { providerId: 'apix990', terminalModel: model.includes('PRO') ? 'X990PRO' : 'X990' };
  }
  if (maker.includes('INGENICO') || model.includes('DX8000')) return { providerId: 'apix990', terminalModel: 'DX8000' };
  if (maker.includes('PAX') || model.includes('A960')) return { providerId: 'apix990', terminalModel: 'A960' };
  return { providerId: null, terminalModel: 'DESCONHECIDO' };
}

export function resolveSelection(choice: ProviderChoice, device: DeviceInfo): ProviderSelection {
  const detected = detectTerminal(device);
  if (choice === 'auto') return detected;
  if (choice === 'simulado') return { providerId: 'simulado', terminalModel: 'SIMULADO' };
  // Override manual: mantém o modelo detectado se for da mesma família.
  if (choice === 'pos7')
    return { providerId: 'pos7', terminalModel: detected.providerId === 'pos7' ? detected.terminalModel : 'P2' };
  return { providerId: 'apix990', terminalModel: detected.providerId === 'apix990' ? detected.terminalModel : 'X990' };
}

export function createProvider(selection: ProviderSelection): PaymentProvider | null {
  switch (selection.providerId) {
    case 'pos7':
      return createPos7Provider(selection.terminalModel);
    case 'apix990':
      return createApiX990Provider(selection.terminalModel);
    case 'simulado':
      return createSimulatedProvider();
    default:
      return null;
  }
}
