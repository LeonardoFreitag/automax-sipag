/**
 * Identificador numérico do parceiro (`idTransactionPartinner`) derivado do
 * uuid do pedido — determinístico, para casar órfãos com
 * `ReadLastOperationResultJson()` mesmo após reinício. FNV-1a 32 bits
 * reduzido a 31 bits (cabe em Int do Kotlin/Java) e nunca zero.
 */
export function partnerIdFromOrderId(orderId: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < orderId.length; i++) {
    hash ^= orderId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  const id = hash & 0x7fffffff;
  return id === 0 ? 1 : id;
}
