import { detectTerminal, resolveSelection } from '../src/providers/selectProvider';

const dev = (manufacturer: string, model: string) => ({
  manufacturer,
  model,
  brand: '',
  device: '',
  sdkInt: 29,
  packageName: 'x',
  versionName: '',
  versionCode: 1,
});

describe('detectTerminal', () => {
  it.each([
    ['SUNMI', 'P2', 'pos7', 'P2'],
    ['Gertec', 'X990', 'apix990', 'X990'],
    ['GERTEC', 'GPOS X990 Pro', 'apix990', 'X990PRO'],
    ['Ingenico', 'DX8000', 'apix990', 'DX8000'],
    ['PAX', 'A960', 'apix990', 'A960'],
    ['samsung', 'SM-A515F', null, 'DESCONHECIDO'],
  ])('%s %s', (m, model, provider, terminal) => {
    expect(detectTerminal(dev(m, model))).toEqual({ providerId: provider, terminalModel: terminal });
  });
  it('override manual', () => {
    expect(resolveSelection('simulado', dev('SUNMI', 'P2')).providerId).toBe('simulado');
    expect(resolveSelection('apix990', dev('samsung', 'x'))).toEqual({ providerId: 'apix990', terminalModel: 'X990' });
  });
});
