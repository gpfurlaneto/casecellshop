import type { Pool } from 'pg';
import type { OrderStatus } from '../checkout/repository.js';

export interface OrderStatusView {
  orderId: number;
  status: OrderStatus;
  /** Chamadas feitas ao ERP para este pedido. */
  attempts: number;
  invoiceId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OrdersRepository {
  getStatus(orderId: number): Promise<OrderStatusView | undefined>;
}

export function createPgOrdersRepository(pool: Pool): OrdersRepository {
  return {
    async getStatus(orderId) {
      const { rows } = await pool.query<{
        orderId: number;
        status: OrderStatus;
        attempts: number;
        invoiceId: string | null;
        createdAt: Date;
        updatedAt: Date;
      }>(
        `SELECT id AS "orderId", status, attempts, invoice_id AS "invoiceId",
                created_at AS "createdAt", updated_at AS "updatedAt"
           FROM orders
          WHERE id = $1`,
        [orderId],
      );
      const row = rows[0];
      if (!row) return undefined;
      return {
        ...row,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      };
    },
  };
}
