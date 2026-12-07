import type { LastOutcome } from '../types/activeOrder';

export type EnginePhase =
  | 'starting'
  | 'not_configured'
  | 'unsupported_terminal'
  | 'terminal_not_ready'
  | 'logging_in'
  | 'login_failed'
  | 'idle'
  | 'charging'
  | 'refunding'
  | 'flushing_result'
  | 'recovering';

export interface CurrentOrderView {
  id: string;
  externalRef?: string | null;
  amountCents: number;
  transactionType: string;
  installmentType?: string | null;
  installmentCount?: number | null;
  operation: string;
  sdkStarted: boolean;
}

export interface EngineState {
  phase: EnginePhase;
  online: boolean;
  terminalId: string;
  providerLabel: string;
  terminalModel: string;
  sdkVersion: string | null;
  current: CurrentOrderView | null;
  /** Aviso de estorno X990: dados que o operador digita no app Sipag. */
  operatorHint: string | null;
  /** PDV pediu cancelamento com a tela da Sipag já aberta. */
  cancelRequestedNotice: boolean;
  lastOutcome: LastOutcome | null;
  lastError: string | null;
  lastUpdatedAt: number;
}

const initialState: EngineState = {
  phase: 'starting',
  online: true,
  terminalId: '',
  providerLabel: '',
  terminalModel: '',
  sdkVersion: null,
  current: null,
  operatorHint: null,
  cancelRequestedNotice: false,
  lastOutcome: null,
  lastError: null,
  lastUpdatedAt: Date.now(),
};

let state: EngineState = initialState;
type Listener = (s: EngineState) => void;
let listeners: Listener[] = [];

export function getEngineState(): EngineState {
  return state;
}

export function setEngineState(patch: Partial<EngineState>): void {
  state = { ...state, ...patch, lastUpdatedAt: Date.now() };
  listeners.forEach(l => l(state));
}

export function resetEngineState(): void {
  state = { ...initialState, lastUpdatedAt: Date.now() };
}

export function subscribeEngineState(listener: Listener): () => void {
  listeners.push(listener);
  listener(state);
  return () => {
    listeners = listeners.filter(l => l !== listener);
  };
}
