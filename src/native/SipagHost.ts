import { NativeModules } from 'react-native';

export interface DeviceInfo {
  manufacturer: string;
  model: string;
  brand: string;
  device: string;
  sdkInt: number;
  packageName: string;
  versionName: string;
  versionCode: number;
}

interface SipagHostModule {
  getDeviceInfo(): Promise<DeviceInfo>;
  bringToFront(): Promise<boolean>;
  startKeepAlive(title: string, text: string): Promise<void>;
  updateKeepAlive(text: string): Promise<void>;
  stopKeepAlive(): Promise<void>;
  /** Lista classes/métodos das libs Sipag encontradas no APK (diagnóstico). */
  describeSdk(): Promise<string>;
  /** Android 11+: "Gerenciar todos os arquivos" concedida (exigência da lib X990). */
  hasAllFilesAccess(): Promise<boolean>;
  openAllFilesAccessSettings(): Promise<boolean>;
}

const native = (NativeModules as { SipagHost?: SipagHostModule }).SipagHost;

const FALLBACK_INFO: DeviceInfo = {
  manufacturer: 'desconhecido',
  model: 'desconhecido',
  brand: '',
  device: '',
  sdkInt: 0,
  packageName: 'br.com.housetech.automax.sipag',
  versionName: '',
  versionCode: 0,
};

export const SipagHost = {
  async getDeviceInfo(): Promise<DeviceInfo> {
    return native ? native.getDeviceInfo() : FALLBACK_INFO;
  },
  async bringToFront(): Promise<boolean> {
    return native ? native.bringToFront() : false;
  },
  async startKeepAlive(title: string, text: string): Promise<void> {
    if (native) await native.startKeepAlive(title, text);
  },
  async updateKeepAlive(text: string): Promise<void> {
    if (native) await native.updateKeepAlive(text);
  },
  async stopKeepAlive(): Promise<void> {
    if (native) await native.stopKeepAlive();
  },
  async describeSdk(): Promise<string> {
    return native ? native.describeSdk() : 'Módulo SipagHost indisponível';
  },
  async hasAllFilesAccess(): Promise<boolean> {
    return native?.hasAllFilesAccess ? native.hasAllFilesAccess() : true;
  },
  async openAllFilesAccessSettings(): Promise<boolean> {
    return native?.openAllFilesAccessSettings ? native.openAllFilesAccessSettings() : false;
  },
};
