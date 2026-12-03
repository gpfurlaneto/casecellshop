import type { Pool, PoolClient } from 'pg';
import { recordSpanException, tracer } from '../../shared/tracing.js';
import type { CheckoutItem } from './hash.js';

export const ORDER_STATUSES = ['PAGO', 'FATURADO'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export interface CreateOrderInput {
  idempotencyKey: string;
  requestHash: string;
  /** Itens em ordem crescente de productId (evita deadlock entre pedidos com os mesmos produtos). */
  items: CheckoutItem[];
  correlationId: string;
  /** Contexto W3C do span checkout.create, gravado na outbox para o worker continuar o trace. */
  traceparent: string | null;
}

export type CreateOrderResult =
  | { kind: 'created'; orderId: number; status: OrderStatus }
  | { kind: 'existing'; orderId: number; status: OrderStatus; requestHash: string }
  | { kind: 'product_not_found'; productIds: number[] }
  | { kind: 'out_of_stock'; productId: number };

export interface CheckoutRepository {
  /** Grava pedido, itens, baixa de estoque e outbox numa transação. Só dá COMMIT em 'created'. */
  createOrder(input: CreateOrderInput): Promise<CreateOrderResult>;
}

export function createPgCheckoutRepository(pool: Pool): CheckoutRepository {
  return {
    async createOrder(input) {
      const client = await pool.connect();
      let broken = false;
      try {
        await client.query('BEGIN');
        const result = await createOrderTx(client, input);
        await client.query(result.kind === 'created' ? 'COMMIT' : 'ROLLBACK');
        return result;
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch {
          broken = true; // conexão em estado desconhecido: descarta em vez de devolver ao pool
        }
        throw err;
      } finally {
        client.release(broken);
      }
    },
  };
}

async function createOrderTx(
  client: PoolClient,
  input: CreateOrderInput,
): Promise<CreateOrderResult> {
  // 1. Garante a chave. Um request simultâneo com a mesma chave fica bloqueado no índice único
  //    até esta transação terminar: após o COMMIT, ele cai no DO NOTHING e lê o pedido; após o
  //    ROLLBACK, ele segue e cria o próprio pedido.
  const inserted = await client.query<{ id: number }>(
    `INSERT INTO orders (idempotency_key, request_hash, status, correlation_id)
     VALUES ($1, $2, 'PAGO', $3)
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING id`,
    [input.idempotencyKey, input.requestHash, input.correlationId],
  );
  const orderId = inserted.rows[0]?.id;

  if (orderId === undefined) {
    const { rows } = await client.query<{
      orderId: number;
      status: OrderStatus;
      requestHash: string;
    }>(
      `SELECT id AS "orderId", status, request_hash AS "requestHash"
         FROM orders
        WHERE idempotency_key = $1`,
      [input.idempotencyKey],
    );
    const existing = rows[0];
    if (!existing) throw new Error('conflito na idempotency_key, mas o pedido não foi encontrado');
    return { kind: 'existing', ...existing };
  }

  // 2. Produtos existem? O preço vem do banco, nunca do cliente.
  const productIds = input.items.map((item) => item.productId);
  const { rows: products } = await client.query<{ id: number; sku: string; priceCents: number }>(
    `SELECT id, sku, price_cents AS "priceCents" FROM products WHERE id = ANY($1::int[])`,
    [productIds],
  );
  const byId = new Map(products.map((p) => [p.id, p]));
  const missing = productIds.filter((id) => !byId.has(id));
  if (missing.length > 0) return { kind: 'product_not_found', productIds: missing };

  // 3. Baixa atômica, item a item, em ordem crescente de productId. Produto sem linha em stock
  //    também não é atualizado e cai em out_of_stock.
  const outOfStock = await reserveStock(client, orderId, input.items);
  if (outOfStock !== undefined) return { kind: 'out_of_stock', productId: outOfStock };

  // 4. Itens (com o preço do momento), total e outbox.
  const lines = input.items.map((item) => {
    const product = byId.get(item.productId)!;
    return {
      productId: item.productId,
      sku: product.sku,
      quantity: item.quantity,
      unitPriceCents: product.priceCents,
    };
  });
  const totalCents = lines.reduce((sum, line) => sum + line.quantity * line.unitPriceCents, 0);

  await client.query(
    `INSERT INTO order_items (order_id, product_id, quantity, unit_price_cents)
     SELECT $1, * FROM unnest($2::int[], $3::int[], $4::int[])`,
    [
      orderId,
      lines.map((l) => l.productId),
      lines.map((l) => l.quantity),
      lines.map((l) => l.unitPriceCents),
    ],
  );
  await client.query(`UPDATE orders SET total_cents = $2 WHERE id = $1`, [orderId, totalCents]);
  await client.query(
    `INSERT INTO outbox (order_id, event_type, payload, correlation_id, traceparent)
     VALUES ($1, 'ORDER_PAID', $2, $3, $4)`,
    [
      orderId,
      JSON.stringify({ orderId, items: lines, totalCents }),
      input.correlationId,
      input.traceparent,
    ],
  );

  return { kind: 'created', orderId, status: 'PAGO' };
}

/**
 * Span checkout.reserve_stock em volta do atomic update. Devolve o productId sem estoque, ou
 * undefined se todos os itens foram baixados.
 */
function reserveStock(
  client: PoolClient,
  orderId: number,
  items: readonly CheckoutItem[],
): Promise<number | undefined> {
  return tracer.startActiveSpan('checkout.reserve_stock', async (span) => {
    span.setAttributes({ 'order.id': orderId, 'checkout.items': items.length });
    try {
      for (const item of items) {
        const { rowCount } = await client.query(
          `UPDATE stock
              SET available = available - $2, updated_at = now()
            WHERE product_id = $1 AND available >= $2`,
          [item.productId, item.quantity],
        );
        if (rowCount === 0) {
          span.setAttributes({ 'stock.result': 'out_of_stock', 'product.id': item.productId });
          return item.productId;
        }
      }
      span.setAttribute('stock.result', 'reserved');
      return undefined;
    } catch (err) {
      recordSpanException(span, err);
      throw err;
    } finally {
      span.end();
    }
  });
}
