import AsyncStorage from '@react-native-async-storage/async-storage';
import { EngineDeps, matchesOrphan, PaymentEngine } from '../src/state/paymentEngine';
import { getEngineState, resetEngineState } from '../src/state/engineStore';
import { getActiveOrder, saveActiveOrder, getLastOutcome } from '../src/storage/activeOrderStorage';
import { DEFAULT_CONFIG } from '../src/storage/configStorage';
import type { PaymentProvider, RunOutcome, LastTransaction } from '../src/providers/types';
import { createSimulatedProvider } from '../src/providers/simulated';
import type { SipagPaymentOrder, SipagResultPayload } from '../src/types/sipagPayment';
import { partnerIdFromOrderId } from '../src/utils/partnerId';

const config = {
  ...DEFAULT_CONFIG,
  userEmail: 'a@b',
  userPassword: 'x',
  terminalId: 'CAIXA01',
  apiBaseUrl: 'http://sim',
};

const mkOrder = (o: Partial<SipagPaymentOrder> = {}): SipagPaymentOrder => ({
  id: 'ord-1',
  terminalId: 'CAIXA01',
  amountCents: 15990,
  transactionType: 'CREDIT',
  installmentType: 'MERCHANT',
  installmentCount: 3,
  status: 'pending',
  ...o,
});

function fakeProvider(
  run: () => Promise<RunOutcome>,
  last: LastTransaction | null = null,
): PaymentProvider & { runs: number } {
  const sim = createSimulatedProvider(0);
  const p = {
    ...sim,
    id: 'apix990' as const,
    terminalModel: 'X990' as const,
    label: 'fake',
    runs: 0,
    run: async () => {
      p.runs++;
      return run();
    },
    lastTransaction: async () => last,
  };
  return p;
}

function makeDeps(provider: PaymentProvider, overrides: Partial<EngineDeps['api']> = {}) {
  const sent: SipagResultPayload[] = [];
  const api: EngineDeps['api'] = {
    fetchPendingOrders: jest.fn(async () => [mkOrder()]),
    fetchOrder: jest.fn(async () => mkOrder({ status: 'sent_to_terminal' })),
    markSent: jest.fn(async () => ({ ok: true as const, order: mkOrder({ status: 'sent_to_terminal' }) })),
    sendResult: jest.fn(async (_id: string, payload: SipagResultPayload) => {
      sent.push(payload);
      return 'accepted' as const;
    }),
    ...overrides,
  };
  let now = 1_000_000;
  const deps: EngineDeps = {
    getConfig: async () => config,
    ensureSession: async () => ({ ok: true }),
    api,
    resolveProvider: async () => provider,
    bringToFront: jest.fn(async () => true),
    notify: () => undefined,
    appState: () => 'active',
    lastSdkReturnAt: () => 0,
    now: () => (now += 10),
    sleep: async () => undefined,
  };
  return { deps, api, sent };
}

const approved: RunOutcome = {
  kind: 'result',
  raw: '{}',
  result: { status: 'approved', authorizationCode: '644098', nsu: '1', installmentCount: 3 },
};

beforeEach(async () => {
  await AsyncStorage.clear();
  resetEngineState();
});

it('pega o pedido, marca /sent, cobra e entrega o /result', async () => {
  const provider = fakeProvider(async () => approved);
  const { deps, api, sent } = makeDeps(provider);
  await new PaymentEngine(deps).tick();
  expect(api.markSent).toHaveBeenCalledWith('ord-1', 'X990');
  expect(provider.runs).toBe(1);
  expect(sent).toEqual([{ ...approved.result, terminalModel: 'X990' }]);
  expect(await getActiveOrder()).toBeNull();
  expect((await getLastOutcome())?.status).toBe('approved');
  expect(getEngineState().phase).toBe('idle');
});

it('409 no /sent: não cobra', async () => {
  const provider = fakeProvider(async () => approved);
  const { deps, sent } = makeDeps(provider, {
    markSent: jest.fn(async () => ({ ok: false as const, conflict: true as const })),
  });
  await new PaymentEngine(deps).tick();
  expect(provider.runs).toBe(0);
  expect(sent).toHaveLength(0);
  expect(await getActiveOrder()).toBeNull();
});

it('cancelRequested antes de abrir a lib: responde canceled sem cobrar', async () => {
  const provider = fakeProvider(async () => approved);
  const { deps, sent } = makeDeps(provider, {
    fetchOrder: jest.fn(async () => mkOrder({ status: 'sent_to_terminal', cancelRequested: true })),
  });
  await new PaymentEngine(deps).tick();
  expect(provider.runs).toBe(0);
  expect(sent[0].status).toBe('canceled');
});

it('pedido inválido vira error sem acionar a lib', async () => {
  const provider = fakeProvider(async () => approved);
  const bad = mkOrder({ installmentType: 'ISSUER', installmentCount: 1 });
  const { deps, sent } = makeDeps(provider, {
    fetchPendingOrders: jest.fn(async () => [bad]),
    markSent: jest.fn(async () => ({ ok: true as const, order: { ...bad, status: 'sent_to_terminal' as const } })),
  });
  await new PaymentEngine(deps).tick();
  expect(provider.runs).toBe(0);
  expect(sent[0]).toMatchObject({ status: 'error' });
  expect(sent[0].displayMessage).toMatch(/Parcelamento/);
});

it('falha de rede no /result: guarda e reenvia até a API aceitar', async () => {
  const provider = fakeProvider(async () => approved);
  let calls = 0;
  const netErr = Object.assign(new Error('Network Error'), { isAxiosError: true });
  const { deps } = makeDeps(provider, {
    sendResult: jest.fn(async () => {
      calls++;
      if (calls === 1) throw netErr;
      return 'accepted' as const;
    }),
  });
  let t = 0;
  deps.now = () => (t += 100_000); // passa do backoff a cada chamada
  const engine = new PaymentEngine(deps);
  await engine.tick();
  expect((await getActiveOrder())?.phase).toBe('result_ready');
  await engine.tick();
  expect(calls).toBe(2);
  expect(await getActiveOrder()).toBeNull();
  expect(provider.runs).toBe(1);
});

it('409 no /result encerra o pedido localmente', async () => {
  const provider = fakeProvider(async () => approved);
  const { deps } = makeDeps(provider, { sendResult: jest.fn(async () => 'conflict' as const) });
  await new PaymentEngine(deps).tick();
  expect(await getActiveOrder()).toBeNull();
});

it('sem retorno da lib: resolve pela última transação quando casa', async () => {
  const order = mkOrder({ status: 'sent_to_terminal' });
  const last: LastTransaction = {
    result: { status: 'approved', authorizationCode: '999', nsu: '5' },
    amountCents: order.amountCents,
    partnerId: partnerIdFromOrderId(order.id),
    raw: '{}',
  };
  const provider = fakeProvider(async () => ({ kind: 'no_response', reason: 'watchdog' }), last);
  const { deps, sent } = makeDeps(provider);
  await new PaymentEngine(deps).tick();
  expect(sent[0]).toMatchObject({ status: 'approved', authorizationCode: '999' });
});

it('órfão no boot sem correspondência vira error', async () => {
  const order = mkOrder({ status: 'sent_to_terminal' });
  await saveActiveOrder({
    order,
    phase: 'sdk_started',
    partnerId: 1,
    providerId: 'apix990',
    terminalModel: 'X990',
    reservedAt: 1,
    sdkStartedAt: 1,
  });
  const last: LastTransaction = { result: { status: 'approved', authorizationCode: '1' }, amountCents: 100, raw: '{}' };
  const provider = fakeProvider(async () => approved, last);
  const { deps, sent } = makeDeps(provider);
  await new PaymentEngine(deps).recover();
  expect(sent[0].status).toBe('error');
  expect(sent[0].displayMessage).toMatch(/confira na maquineta/);
});

it('boot com pedido reservado ainda pending na API: só solta', async () => {
  await saveActiveOrder({
    order: mkOrder(),
    phase: 'reserved',
    partnerId: 1,
    providerId: 'apix990',
    terminalModel: 'X990',
    reservedAt: 1,
  });
  const provider = fakeProvider(async () => approved);
  const { deps, sent } = makeDeps(provider, { fetchOrder: jest.fn(async () => mkOrder({ status: 'pending' })) });
  await new PaymentEngine(deps).recover();
  expect(sent).toHaveLength(0);
  expect(await getActiveOrder()).toBeNull();
});

it('não pega pedido novo enquanto a tela Sipag pode estar aberta', async () => {
  const provider = fakeProvider(async () => approved);
  const { deps, api } = makeDeps(provider);
  deps.appState = () => 'background';
  deps.lastSdkReturnAt = () => 1_000_000;
  deps.now = () => 1_000_500;
  await new PaymentEngine(deps).tick();
  expect(api.fetchPendingOrders).not.toHaveBeenCalled();
});

describe('matchesOrphan', () => {
  const active = {
    order: mkOrder(),
    phase: 'sdk_started' as const,
    partnerId: 7,
    providerId: 'x',
    terminalModel: 'X990',
    reservedAt: 1000,
    sdkStartedAt: 100_000,
  };
  const r = { status: 'approved' as const };
  it('exige valor igual', () =>
    expect(matchesOrphan({ result: r, amountCents: 1, partnerId: 7, raw: '' }, active)).toBe(false));
  it('parceiro igual', () =>
    expect(matchesOrphan({ result: r, amountCents: 15990, partnerId: 7, raw: '' }, active)).toBe(true));
  it('parceiro diferente', () =>
    expect(matchesOrphan({ result: r, amountCents: 15990, partnerId: 8, raw: '' }, active)).toBe(false));
  it('sem parceiro, horário posterior', () =>
    expect(matchesOrphan({ result: r, amountCents: 15990, time: 100_500, raw: '' }, active)).toBe(true));
  it('sem parceiro e sem horário', () =>
    expect(matchesOrphan({ result: r, amountCents: 15990, raw: '' }, active)).toBe(false));
});

describe('pré-requisito do aparelho (checkReady)', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    resetEngineState();
  });
  it('sem a permissão de arquivos não retira pedidos; concedida, volta a cobrar', async () => {
    const provider = fakeProvider(async () => ({
      kind: 'result',
      raw: '{}',
      result: { status: 'approved', authorizationCode: '1' },
    }));
    let blocker: string | null = 'Falta a permissão "Gerenciar todos os arquivos"';
    (provider as PaymentProvider).checkReady = async () => blocker;
    const { deps, api, sent } = makeDeps(provider);
    const engine = new PaymentEngine(deps);

    await engine.tick();
    expect(getEngineState().phase).toBe('terminal_not_ready');
    expect(getEngineState().lastError).toMatch(/Gerenciar todos os arquivos/);
    expect(api.fetchPendingOrders).not.toHaveBeenCalled();
    expect(provider.runs).toBe(0);

    blocker = null;
    await engine.tick();
    expect(provider.runs).toBe(1);
    expect(sent[0].status).toBe('approved');
  });
});
