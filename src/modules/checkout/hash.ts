import { createHash } from 'node:crypto';

export interface CheckoutItem {
  productId: number;
  quantity: number;
}

/** Itens só com os campos que importam, ordenados por productId (ordem crescente). */
export function canonicalItems(items: readonly CheckoutItem[]): CheckoutItem[] {
  return items
    .map(({ productId, quantity }) => ({ productId, quantity }))
    .sort((a, b) => a.productId - b.productId);
}

/**
 * SHA-256 da forma canônica do body: o mesmo pedido gera o mesmo hash, independentemente da
 * ordem dos itens, da ordem das chaves, de espaços ou de campos desconhecidos.
 */
export function hashCheckoutRequest(items: readonly CheckoutItem[]): string {
  const canonical = JSON.stringify({ items: canonicalItems(items) });
  return createHash('sha256').update(canonical).digest('hex');
}
