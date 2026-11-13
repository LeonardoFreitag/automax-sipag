/**
 * @jest-environment node
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { api } from '../src/api/httpClient';
import * as sipagApi from '../src/api/sipagPaymentApi';
import { ensureSession } from '../src/api/authApi';
import { createSimulatedProvider } from '../src/providers/simulated';
import { EngineDeps, PaymentEngine } from '../src/state/paymentEngine';
import { DEFAULT_CONFIG, getConfig, saveConfig } from '../src/storage/configStorage';
import { getActiveOrder } from '../src/storage/activeOrderStorage';
import { startFakeApi } from './support/fakeSipagApi';

api.defaults.adapter = 'http';
const axios = require('axios');
axios.defaults.adapter = 'http';

let server: Awaited<ReturnType<typeof startFakeApi>>;

beforeAll(async () => {
  server = await startFakeApi();
});
afterAll(() => server.close());

beforeEach(async () => {
  await AsyncStorage.clear();
  server.orders.clear();
  server.log.length = 0;
  await saveConfig({
    ...DEFAULT_CONFIG,
    apiBaseUrl: server.url,
    userEmail: 'app@teste',
    userPassword: '123',
    terminalId: 'CAIXA01',
  });
});

function engine() {
  const deps: EngineDeps = {
    getConfig,
    ensureSession,
    api: sipagApi,
    resolveProvider: async () => createSimulatedProvider(0),
    bringToFront: async () => true,
    notify: () => undefined,
    appState: () => 'active',
    lastSdkReturnAt: () => 0,
    now: () => Date.now(),
    sleep: ms => new Promise(r => setTimeout(r, Math.min(ms, 5))),
  };
  return new PaymentEngine(deps);
}

it('crédito 3x loja aprovado ponta a ponta', async () => {
  server.add({
    id: 'p1',
    amountCents: 15990,
    transactionType: 'CREDIT',
    installmentType: 'MERCHANT',
    installmentCount: 3,
  });
  await engine().tick();
  const o = server.orders.get('p1')!;
  expect(o.status).toBe('approved');
  expect(o.terminalModel).toBe('SIMULADO');
  expect(o.result).toMatchObject({ status: 'approved', installmentCount: 3, terminalModel: 'SIMULADO' });
  expect(String(o.result!.authorizationCode)).toMatch(/^\d{6}$/);
  expect(await getActiveOrder()).toBeNull();
});

it('pix aprovado leva pixId e E2E; recusado não manda installmentCount', async () => {
  server.add({ id: 'pix', amountCents: 1000, transactionType: 'INSTANT_PAYMENT' });
  await engine().tick();
  expect(server.orders.get('pix')!.result).toMatchObject({ status: 'approved' });
  expect(server.orders.get('pix')!.result!.pixEndToEndId).toBeTruthy();

  server.add({
    id: 'neg',
    amountCents: 1001,
    transactionType: 'CREDIT',
    installmentType: 'MERCHANT',
    installmentCount: 2,
  });
  await engine().tick();
  expect(server.orders.get('neg')!.status).toBe('declined');
  expect(server.orders.get('neg')!.result!.installmentCount).toBeUndefined();
});

it('token expirado: refresh transparente e o pedido segue', async () => {
  await engine().tick(); // login
  server.expireAllTokens();
  server.add({ id: 'p2' });
  await engine().tick();
  expect(server.log).toContain('GET /sipagPayment/pending 401');
  expect(server.log).toContain('POST /users/sessions/refreshToken 200');
  expect(server.orders.get('p2')!.status).toBe('approved');
});

it('pedido de outro terminal é ignorado', async () => {
  server.add({ id: 'outro', terminalId: 'CAIXA02' });
  await engine().tick();
  expect(server.orders.get('outro')!.status).toBe('pending');
});

it('aprovado sem autorização (centavos ,04) chega como error', async () => {
  server.add({ id: 'g', amountCents: 504, transactionType: 'CREDIT' });
  await engine().tick();
  expect(server.orders.get('g')!.result).toMatchObject({ status: 'error' });
});
