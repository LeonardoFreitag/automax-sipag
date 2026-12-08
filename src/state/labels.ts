import { formatCentsToBRL } from '../utils/currency';
import type { CurrentOrderView, EnginePhase } from './engineStore';

export const PHASE_LABELS: Record<EnginePhase, string> = {
  starting: 'Iniciando…',
  not_configured: 'Configure o terminal (toque em Configuração)',
  unsupported_terminal: 'Terminal não suportado — escolha o provider em Configuração',
  terminal_not_ready: 'Maquineta não está pronta para cobrar',
  logging_in: 'Autenticando…',
  login_failed: 'Falha de login — confira as credenciais em Configuração',
  idle: 'Aguardando venda no caixa',
  charging: 'Cobrança em andamento',
  refunding: 'Estorno em andamento',
  flushing_result: 'Enviando resultado ao caixa…',
  recovering: 'Verificando operação anterior…',
};

const TYPE_LABELS: Record<string, string> = {
  CREDIT: 'Crédito',
  DEBIT: 'Débito',
  VOUCHER: 'Voucher',
  INSTANT_PAYMENT: 'Pix',
};

export function describeType(
  transactionType: string,
  installmentType?: string | null,
  installmentCount?: number | null,
): string {
  const base = TYPE_LABELS[transactionType] ?? transactionType;
  if (transactionType !== 'CREDIT' || !installmentType || installmentType === 'NONE') {
    return transactionType === 'CREDIT' ? `${base} à vista` : base;
  }
  return `${base} ${installmentCount ?? '?'}x (${installmentType === 'MERCHANT' ? 'loja' : 'emissor'})`;
}

export function describeOrder(
  order: Pick<
    CurrentOrderView,
    'amountCents' | 'transactionType' | 'installmentType' | 'installmentCount' | 'operation'
  >,
): string {
  const verb = order.operation === 'cancellation' ? 'Estornando' : 'Cobrando';
  return `${verb} ${formatCentsToBRL(order.amountCents)} — ${describeType(
    order.transactionType,
    order.installmentType,
    order.installmentCount,
  )}`;
}

export const STATUS_LABELS: Record<string, string> = {
  approved: 'Aprovado',
  declined: 'Recusado',
  canceled: 'Cancelado',
  error: 'Erro',
};
