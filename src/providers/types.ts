import type { SipagPaymentOrder, SipagResultPayload, TerminalModel } from '../types/sipagPayment';

export type ProviderId = 'pos7' | 'apix990' | 'simulado';

/** Pedido validado e traduzido para a lib — produzido antes de a lib ser acionada. */
export interface PreparedRequest {
  kind: 'payment' | 'refund';
  order: SipagPaymentOrder;
  partnerId: number;
  /** Corpo enviado ao módulo nativo (formato próprio de cada provider). */
  native: Record<string, unknown>;
  /** Texto para o operador quando o estorno exige digitação no aparelho (X990). */
  operatorHint?: string;
}

export type RunOutcome =
  | { kind: 'result'; result: SipagResultPayload; raw: string }
  /** A lib não respondeu (watchdog) ou a espera foi interrompida: resolver como órfão. */
  | { kind: 'no_response'; reason: string };

export interface LastTransaction {
  result: SipagResultPayload;
  amountCents?: number;
  partnerId?: number;
  /** epoch ms, quando a lib informar horário. */
  time?: number;
  raw: string;
}

export interface PaymentProvider {
  id: ProviderId;
  terminalModel: TerminalModel;
  label: string;
  /**
   * Pré-requisito do aparelho que impede cobrar (ex.: permissão de arquivos na X990).
   * Devolve o texto para o operador, ou null quando está tudo certo.
   */
  checkReady?(): Promise<string | null>;
  /** Valida e traduz o pedido. Lança MappingError se o pedido não puder ser executado. */
  prepare(order: SipagPaymentOrder, partnerId: number): PreparedRequest;
  /** Aciona a lib e espera o desfecho + volta ao primeiro plano. Nunca lança. */
  run(request: PreparedRequest, signal: AbortSignal): Promise<RunOutcome>;
  lastTransaction(): Promise<LastTransaction | null>;
  reprint(kind: 'card' | 'pix'): Promise<void>;
  sdkVersion(): Promise<string | null>;
}

export class MappingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MappingError';
  }
}
