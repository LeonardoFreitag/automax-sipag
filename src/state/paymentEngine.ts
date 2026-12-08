/**
 * Motor da fila do terminal (spec `fila-terminal` + `cobranca-sipag`).
 *
 * Ciclo (um pedido por vez, laço sequencial — nunca dois ticks ao mesmo tempo):
 *   pedido ativo com desfecho?  → PATCH /result (backoff) e só então apaga
 *   senão GET /pending → PATCH /sent → prepara (valida) → grava `sdk_started`
 *        → traz o app para frente → lib Sipag → grava `result_ready` → PATCH /result
 *
 * Regra de ouro: o pedido ativo é persistido antes de acionar a lib e só é
 * apagado depois de a API aceitar o desfecho (2xx ou 409).
 */
import { AppState } from 'react-native';
import { ensureSession } from '../api/authApi';
import { describeHttpError, isNetworkError } from '../api/httpClient';
import * as sipagApi from '../api/sipagPaymentApi';
import { SipagHost } from '../native/SipagHost';
import { getLastSdkReturnAt } from '../providers/nativeBridge';
import { createProvider, resolveSelection } from '../providers/selectProvider';
import { MappingError, PaymentProvider, LastTransaction } from '../providers/types';
import { applyApprovalGuards } from '../providers/guards';
import {
  clearActiveOrder,
  getActiveOrder,
  getLastOutcome,
  saveActiveOrder,
  saveLastOutcome,
} from '../storage/activeOrderStorage';
import { AppConfig, getConfig, isConfigComplete } from '../storage/configStorage';
import type { ActiveOrder } from '../types/activeOrder';
import type { SipagPaymentOrder, SipagResultPayload } from '../types/sipagPayment';
import { appLog } from '../utils/appLog';
import { partnerIdFromOrderId } from '../utils/partnerId';
import { CurrentOrderView, setEngineState } from './engineStore';
import { describeOrder, PHASE_LABELS } from './labels';

const FLUSH_BACKOFF_BASE_MS = 2000;
const FLUSH_BACKOFF_MAX_MS = 30000;
const CANCEL_WATCH_INTERVAL_MS = 3000;
/** Margem de relógio ao casar a última transação da lib com o pedido órfão. */
const ORPHAN_TIME_TOLERANCE_MS = 60_000;
/** Depois de um retorno da lib, não pega pedido novo enquanto o app não voltar à frente (até este limite). */
const SIPAG_SCREEN_GRACE_MS = 60_000;

export interface EngineDeps {
  getConfig: () => Promise<AppConfig>;
  ensureSession: typeof ensureSession;
  api: Pick<typeof sipagApi, 'fetchPendingOrders' | 'fetchOrder' | 'markSent' | 'sendResult'>;
  resolveProvider: (config: AppConfig) => Promise<PaymentProvider | null>;
  bringToFront: () => Promise<boolean>;
  notify: (text: string) => void;
  appState: () => string;
  lastSdkReturnAt: () => number;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}

async function defaultResolveProvider(config: AppConfig): Promise<PaymentProvider | null> {
  const device = await SipagHost.getDeviceInfo();
  return createProvider(resolveSelection(config.provider, device));
}

export const defaultDeps: EngineDeps = {
  getConfig,
  ensureSession,
  api: sipagApi,
  resolveProvider: defaultResolveProvider,
  bringToFront: () => SipagHost.bringToFront(),
  notify: text => {
    SipagHost.updateKeepAlive(text).catch(() => undefined);
  },
  appState: () => AppState.currentState,
  lastSdkReturnAt: getLastSdkReturnAt,
  now: () => Date.now(),
  sleep: ms => new Promise(r => setTimeout(r, ms)),
};

function toView(active: ActiveOrder): CurrentOrderView {
  const o = active.order;
  return {
    id: o.id,
    externalRef: o.externalRef,
    amountCents: o.amountCents,
    transactionType: o.transactionType,
    installmentType: o.installmentType,
    installmentCount: o.installmentCount,
    operation: o.operation ?? 'payment',
    sdkStarted: active.phase !== 'reserved',
  };
}

function busyPhase(order: SipagPaymentOrder) {
  return (order.operation ?? 'payment') === 'cancellation' ? 'refunding' : 'charging';
}

/** A última transação da lib corresponde ao pedido órfão? Exige valor igual E (parceiro igual OU horário após o início). */
export function matchesOrphan(last: LastTransaction, active: ActiveOrder): boolean {
  if (last.amountCents === undefined || last.amountCents !== active.order.amountCents) return false;
  if (last.partnerId !== undefined) return last.partnerId === active.partnerId;
  if (last.time !== undefined) {
    const started = active.sdkStartedAt ?? active.reservedAt;
    return last.time >= started - ORPHAN_TIME_TOLERANCE_MS;
  }
  return false;
}

export class PaymentEngine {
  private running = false;
  private wakeUp: (() => void) | null = null;
  private provider: PaymentProvider | null = null;
  private providerKey = '';
  private flushFailures = 0;
  private nextFlushAt = 0;
  private waitController: AbortController | null = null;
  private busy = false;

  constructor(private deps: EngineDeps = defaultDeps) {}

  // ---------- ciclo de vida ----------

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    appLog('BOOT', 'motor iniciado');
    setEngineState({ lastOutcome: await getLastOutcome() });
    try {
      await this.recover();
    } catch (error) {
      this.reportUnexpected('recuperação', error);
    }
    this.loop();
  }

  stop(): void {
    this.running = false;
    this.wake();
  }

  /** Corta a espera entre ciclos (ex.: config salva, app voltou à frente). */
  wake(): void {
    const w = this.wakeUp;
    this.wakeUp = null;
    w?.();
  }

  /** Força a próxima seleção de provider (config mudou). */
  invalidateProvider(): void {
    this.provider = null;
    this.providerKey = '';
  }

  private async loop(): Promise<void> {
    while (this.running) {
      try {
        await this.tick();
      } catch (error) {
        this.reportUnexpected('ciclo', error);
      }
      if (!this.running) break;
      const config = await this.deps.getConfig();
      await new Promise<void>(resolve => {
        const timer = setTimeout(() => {
          this.wakeUp = null;
          resolve();
        }, config.pollIntervalMs);
        this.wakeUp = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
  }

  private reportUnexpected(context: string, error: unknown): void {
    appLog('ERROR', `erro inesperado (${context}): ${String(error)}`);
    setEngineState({ lastError: `Erro inesperado (${context}): ${String((error as Error)?.message ?? error)}` });
  }

  private async getProvider(config: AppConfig): Promise<PaymentProvider | null> {
    const key = config.provider;
    if (this.provider && this.providerKey === key) return this.provider;
    this.provider = await this.deps.resolveProvider(config);
    this.providerKey = key;
    if (this.provider) {
      const sdkVersion = await this.provider.sdkVersion().catch(() => null);
      appLog('CONFIG', `provider ${this.provider.id} (${this.provider.terminalModel}) lib ${sdkVersion ?? '?'}`);
      setEngineState({
        providerLabel: this.provider.label,
        terminalModel: this.provider.terminalModel,
        sdkVersion,
      });
    }
    return this.provider;
  }

  // ---------- um ciclo ----------

  async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.tickInner();
    } finally {
      this.busy = false;
    }
  }

  private async tickInner(): Promise<void> {
    const config = await this.deps.getConfig();
    setEngineState({ terminalId: config.terminalId });
    if (!isConfigComplete(config)) {
      setEngineState({ phase: 'not_configured' });
      return;
    }

    const active = await getActiveOrder();
    if (active) {
      if (active.phase === 'result_ready') {
        await this.flush(active);
      } else {
        // Pedido em `reserved`/`sdk_started` sem execução em curso (não deveria
        // acontecer fora do boot) → mesma rotina da recuperação.
        await this.recover();
      }
      return;
    }

    const provider = await this.getProvider(config);
    if (!provider) {
      setEngineState({ phase: 'unsupported_terminal', providerLabel: '', terminalModel: '' });
      return;
    }

    // Pré-requisito do aparelho (ex.: permissão de arquivos da lib X990): sem ele não retira pedidos.
    const blocker = provider.checkReady ? await provider.checkReady().catch(() => null) : null;
    if (blocker) {
      setEngineState({ phase: 'terminal_not_ready', lastError: blocker, current: null });
      this.deps.notify(PHASE_LABELS.terminal_not_ready);
      return;
    }

    const session = await this.deps.ensureSession();
    if (!session.ok) {
      setEngineState({ phase: 'login_failed', lastError: session.error ?? 'Falha de login' });
      return;
    }

    // Doc Sipag: não iniciar outra operação enquanto a tela do app Sipag ainda estiver aberta.
    if (this.deps.appState() !== 'active' && this.deps.now() - this.deps.lastSdkReturnAt() < SIPAG_SCREEN_GRACE_MS) {
      return;
    }

    let orders: SipagPaymentOrder[];
    try {
      orders = await this.deps.api.fetchPendingOrders(config.terminalId);
    } catch (error) {
      const offline = isNetworkError(error);
      setEngineState({
        online: !offline,
        lastError: offline ? 'Sem conexão com a API' : `Falha ao consultar a fila (${describeHttpError(error)})`,
      });
      return;
    }

    const next = orders
      .filter(o => o.status === 'pending')
      .sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''))[0];
    if (!next) {
      setEngineState({
        phase: 'idle',
        online: true,
        lastError: null,
        current: null,
        operatorHint: null,
        cancelRequestedNotice: false,
      });
      this.deps.notify(PHASE_LABELS.idle);
      return;
    }

    await this.processOrder(next, provider);
  }

  // ---------- execução de um pedido ----------

  private async processOrder(order: SipagPaymentOrder, provider: PaymentProvider): Promise<void> {
    const partnerId = partnerIdFromOrderId(order.id);
    appLog('ORDER', `pedido ${order.id} recebido`, {
      externalRef: order.externalRef,
      operation: order.operation ?? 'payment',
      amountCents: order.amountCents,
      transactionType: order.transactionType,
      installmentType: order.installmentType,
      installmentCount: order.installmentCount,
      partnerId,
    });

    let active: ActiveOrder = {
      order,
      phase: 'reserved',
      partnerId,
      providerId: provider.id,
      terminalModel: provider.terminalModel,
      reservedAt: this.deps.now(),
    };
    await saveActiveOrder(active);

    let sent: Awaited<ReturnType<typeof sipagApi.markSent>> | null = null;
    for (let attempt = 1; attempt <= 3 && !sent; attempt++) {
      try {
        sent = await this.deps.api.markSent(order.id, provider.terminalModel);
      } catch (error) {
        appLog('ERROR', `PATCH /sent tentativa ${attempt}: ${describeHttpError(error)}`);
        if (attempt < 3) await this.deps.sleep(1000);
      }
    }
    if (!sent || !sent.ok) {
      // 409 (outro terminal/expirou/cancelou) ou sem confirmação da API: não cobra.
      appLog('ORDER', `pedido ${order.id} descartado (${sent ? '409 no /sent' : 'sem resposta do /sent'})`);
      await clearActiveOrder();
      setEngineState({ phase: 'idle', current: null });
      return;
    }
    const fresh = sent.order ? { ...order, ...sent.order } : order;
    active = { ...active, order: fresh };

    setEngineState({
      phase: busyPhase(fresh),
      online: true,
      lastError: null,
      current: toView(active),
      cancelRequestedNotice: false,
      operatorHint: null,
    });
    this.deps.notify(describeOrder(toView(active)));

    if (fresh.cancelRequested) {
      await this.finish(active, { status: 'canceled', displayMessage: 'Cancelado pelo caixa antes de iniciar' }, '');
      return;
    }

    let prepared;
    try {
      prepared = provider.prepare(fresh, partnerId);
    } catch (error) {
      const message = error instanceof MappingError ? error.message : `Falha ao preparar a cobrança: ${String(error)}`;
      await this.finish(active, { status: 'error', displayMessage: message }, '');
      return;
    }

    // Última chance de abortar sem tocar na lib.
    try {
      const latest = await this.deps.api.fetchOrder(fresh.id);
      if (latest?.cancelRequested) {
        await this.finish(active, { status: 'canceled', displayMessage: 'Cancelado pelo caixa antes de iniciar' }, '');
        return;
      }
    } catch {
      /* segue: a releitura é só uma otimização */
    }

    active = { ...active, phase: 'sdk_started', sdkStartedAt: this.deps.now() };
    await saveActiveOrder(active);
    setEngineState({ current: toView(active), operatorHint: prepared.operatorHint ?? null });

    if (this.deps.appState() !== 'active') {
      await this.deps.bringToFront().catch(() => false);
      await this.deps.sleep(500);
    }

    const stopWatch = this.watchCancelRequested(fresh.id);
    this.waitController = new AbortController();
    let outcome;
    try {
      outcome = await provider.run(prepared, this.waitController.signal);
    } finally {
      stopWatch();
      this.waitController = null;
    }

    if (outcome.kind === 'no_response') {
      appLog('ORPHAN', `pedido ${fresh.id}: ${outcome.reason}`);
      await this.resolveOrphan(active, provider, outcome.reason);
      return;
    }
    await this.finish(active, outcome.result, outcome.raw);
  }

  /** Relê o pedido a cada ~3 s enquanto a lib está aberta, só para avisar o operador. */
  private watchCancelRequested(id: string): () => void {
    let stopped = false;
    const run = async () => {
      while (!stopped) {
        await this.deps.sleep(CANCEL_WATCH_INTERVAL_MS);
        if (stopped) break;
        try {
          const o = await this.deps.api.fetchOrder(id);
          if (o?.cancelRequested) {
            appLog('ORDER', `cancelRequested recebido para ${id} com a lib aberta`);
            setEngineState({ cancelRequestedNotice: true });
            break;
          }
        } catch {
          /* rede instável: tenta no próximo */
        }
      }
    };
    run();
    return () => {
      stopped = true;
    };
  }

  /** Operador: "Resolver operação travada" — interrompe a espera e consulta a última transação da lib. */
  interruptWait(): boolean {
    if (!this.waitController) return false;
    this.waitController.abort();
    return true;
  }

  private async finish(active: ActiveOrder, result: SipagResultPayload, raw: string): Promise<void> {
    const withModel: SipagResultPayload = { ...result, terminalModel: result.terminalModel ?? active.terminalModel };
    if (withModel.status !== 'approved') delete withModel.installmentCount;
    const updated: ActiveOrder = { ...active, phase: 'result_ready', result: withModel, rawSdkResponse: raw };
    appLog('RESULT', `pedido ${active.order.id} → ${withModel.status}`, withModel);
    await saveActiveOrder(updated);
    this.flushFailures = 0;
    this.nextFlushAt = 0;
    await this.flush(updated);
  }

  // ---------- entrega do desfecho ----------

  private async flush(active: ActiveOrder): Promise<void> {
    if (!active.result) return;
    if (this.deps.now() < this.nextFlushAt) return;
    setEngineState({ phase: 'flushing_result', current: toView(active) });
    try {
      const outcome = await this.deps.api.sendResult(active.order.id, active.result);
      appLog('RESULT', `PATCH /result ${active.order.id} ${outcome === 'accepted' ? 'OK' : '409 (já finalizado)'}`);
      const lastOutcome = {
        orderId: active.order.id,
        externalRef: active.order.externalRef,
        operation: active.order.operation ?? 'payment',
        amountCents: active.order.amountCents,
        transactionType: active.order.transactionType,
        installmentType: active.order.installmentType,
        installmentCount: active.order.installmentCount,
        status: active.result.status,
        displayMessage: active.result.displayMessage,
        finishedAt: this.deps.now(),
      };
      await saveLastOutcome(lastOutcome);
      await clearActiveOrder();
      this.flushFailures = 0;
      this.nextFlushAt = 0;
      setEngineState({
        phase: 'idle',
        online: true,
        lastError: null,
        current: null,
        operatorHint: null,
        cancelRequestedNotice: false,
        lastOutcome,
      });
    } catch (error) {
      this.flushFailures += 1;
      const backoff = Math.min(FLUSH_BACKOFF_BASE_MS * 2 ** (this.flushFailures - 1), FLUSH_BACKOFF_MAX_MS);
      this.nextFlushAt = this.deps.now() + backoff;
      const offline = isNetworkError(error);
      appLog(
        'ERROR',
        `PATCH /result ${active.order.id} falhou (${describeHttpError(error)}); nova tentativa em ${backoff} ms`,
      );
      setEngineState({
        online: !offline,
        lastError: offline
          ? 'Sem conexão — resultado será reenviado assim que a rede voltar'
          : `Falha ao gravar o resultado (${describeHttpError(error)}) — tentando novamente`,
      });
    }
  }

  // ---------- recuperação (boot / órfão) ----------

  async recover(): Promise<void> {
    const active = await getActiveOrder();
    if (!active) return;
    setEngineState({ phase: 'recovering', current: toView(active) });
    appLog('BOOT', `pedido ativo ${active.order.id} na fase ${active.phase}`);

    if (active.phase === 'result_ready') {
      await this.flush(active);
      return;
    }

    if (active.phase === 'reserved') {
      // A lib nunca foi acionada. Se o pedido ainda está `pending` na API, apenas solta;
      // se já está `sent_to_terminal` por nós, fecha como erro para o PDV refazer.
      try {
        const remote = await this.deps.api.fetchOrder(active.order.id);
        if (remote?.status === 'pending') {
          await clearActiveOrder();
          setEngineState({ phase: 'idle', current: null });
          return;
        }
        if (remote && remote.status !== 'sent_to_terminal') {
          await clearActiveOrder();
          setEngineState({ phase: 'idle', current: null });
          return;
        }
      } catch {
        return; // sem rede: tenta no próximo ciclo
      }
      await this.finish(
        active,
        { status: 'error', displayMessage: 'Maquineta reiniciou antes de iniciar a cobrança — refaça no caixa' },
        '',
      );
      return;
    }

    const config = await this.deps.getConfig();
    const provider = await this.getProvider(config);
    await this.resolveOrphan(active, provider, 'App reiniciado com a operação em andamento');
  }

  private async resolveOrphan(active: ActiveOrder, provider: PaymentProvider | null, reason: string): Promise<void> {
    let last: LastTransaction | null = null;
    try {
      last = provider ? await provider.lastTransaction() : null;
    } catch (error) {
      appLog('ERROR', `lastTransaction falhou: ${String(error)}`);
    }
    appLog(
      'ORPHAN',
      'última transação da lib',
      last ? { raw: last.raw, amountCents: last.amountCents, partnerId: last.partnerId, time: last.time } : null,
    );

    if (last && matchesOrphan(last, active)) {
      const result = applyApprovalGuards(active.order, { ...last.result });
      await this.finish(active, result, last.raw);
      return;
    }
    await this.finish(
      active,
      { status: 'error', displayMessage: `Resultado não confirmado — confira na maquineta (${reason})` },
      last?.raw ?? '',
    );
  }

  // ---------- operador ----------

  async reprintLast(): Promise<void> {
    if (await getActiveOrder()) throw new Error('Há uma operação em andamento');
    const config = await this.deps.getConfig();
    const provider = await this.getProvider(config);
    if (!provider) throw new Error('Terminal não suportado');
    const last = await getLastOutcome();
    const kind = last?.transactionType === 'INSTANT_PAYMENT' ? 'pix' : 'card';
    appLog('SDK_OUT', `reimpressão (${kind})`);
    await provider.reprint(kind);
  }
}

export const paymentEngine = new PaymentEngine();
