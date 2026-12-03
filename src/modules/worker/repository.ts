import type { Pool, PoolClient } from 'pg';
import type { OrderStatus } from '../checkout/repository.js';
import type { OutboxStats } from '../../shared/metrics.js';

export interface OutboxEvent {
  id: number;
  orderId: number;
  payload: unknown;
  /** Falhas anteriores deste evento. */
  attempts: number;
  correlationId: string;
  /** Contexto W3C do checkout (span checkout.create); null em eventos anteriores à Fase 4. */
  traceparent: string | null;
}

// As funções a seguir recebem o client da transação aberta pelo worker.

/**
 * Trava o próximo evento pendente e vencido. SKIP LOCKED: um evento já travado por outra
 * execução é pulado, então duas execuções nunca pegam a mesma linha.
 */
export async function claimNextEvent(client: PoolClient): Promise<OutboxEvent | undefined> {
  const { rows } = await client.query<OutboxEvent>(
    `SELECT id, order_id AS "orderId", payload, attempts, correlation_id AS "correlationId",
            traceparent
       FROM outbox
      WHERE status = 'PENDENTE' AND next_attempt_at <= now()
      ORDER BY next_attempt_at, id
      LIMIT 1
      FOR UPDATE SKIP LOCKED`,
  );
  return rows[0];
}

/** Trava o pedido do evento e devolve o status atual. */
export async function lockOrderStatus(client: PoolClient, orderId: number): Promise<OrderStatus> {
  const { rows } = await client.query<{ status: OrderStatus }>(
    'SELECT status FROM orders WHERE id = $1 FOR UPDATE',
    [orderId],
  );
  const order = rows[0];
  if (!order) throw new Error(`pedido ${orderId} do evento da outbox não encontrado`);
  return order.status;
}

/** Evento de um pedido já faturado: fecha o evento sem chamar o ERP. */
export async function markEventSkipped(client: PoolClient, eventId: number): Promise<void> {
  await client.query(
    `UPDATE outbox SET status = 'PROCESSADO', processed_at = now() WHERE id = $1`,
    [eventId],
  );
}

/**
 * ERP faturou: pedido PAGO → FATURADO e evento PROCESSADO. O WHERE status = 'PAGO' garante que
 * o pedido não é faturado duas vezes. Devolve false se o pedido não estava PAGO.
 */
export async function markInvoiced(
  client: PoolClient,
  event: OutboxEvent,
  invoiceId: string,
): Promise<boolean> {
  const { rowCount } = await client.query(
    `UPDATE orders
        SET status = 'FATURADO', invoice_id = $2, attempts = attempts + 1, updated_at = now()
      WHERE id = $1 AND status = 'PAGO'`,
    [event.orderId, invoiceId],
  );
  await client.query(
    `UPDATE outbox
        SET status = 'PROCESSADO', attempts = attempts + 1, processed_at = now()
      WHERE id = $1`,
    [event.id],
  );
  return rowCount === 1;
}

/**
 * ERP falhou: grava a tentativa e o erro no evento e no pedido. Com dlq = true o evento vai para
 * DLQ (o pedido continua PAGO); senão, é reagendado para now() + retryDelayMs.
 */
export async function markFailed(
  client: PoolClient,
  event: OutboxEvent,
  lastError: string,
  options: { dlq: boolean; retryDelayMs: number },
): Promise<void> {
  await client.query(
    `UPDATE orders
        SET attempts = attempts + 1, last_error = $2, updated_at = now()
      WHERE id = $1`,
    [event.orderId, lastError],
  );
  await client.query(
    `UPDATE outbox
        SET attempts = attempts + 1,
            last_error = $2,
            status = CASE WHEN $3::boolean THEN 'DLQ' ELSE status END,
            next_attempt_at = CASE WHEN $3::boolean THEN next_attempt_at
                                   ELSE now() + $4 * interval '1 millisecond' END
      WHERE id = $1`,
    [event.id, lastError, options.dlq, options.retryDelayMs],
  );
}

/**
 * Retrato da outbox para os gauges do /metrics (outbox_events e outbox_oldest_pending_age_seconds).
 * PENDENTE inclui os retries agendados (next_attempt_at no futuro). A idade conta desde a criação.
 */
export async function getOutboxStats(pool: Pool): Promise<OutboxStats> {
  const { rows } = await pool.query<OutboxStats>(
    `SELECT count(*) FILTER (WHERE status = 'PENDENTE')::int AS "pending",
            count(*) FILTER (WHERE status = 'DLQ')::int      AS "dlq",
            COALESCE(EXTRACT(EPOCH FROM now() - min(created_at) FILTER (WHERE status = 'PENDENTE')), 0)::float8
                                                            AS "oldestPendingAgeSeconds"
       FROM outbox
      WHERE status IN ('PENDENTE', 'DLQ')`,
  );
  return rows[0]!;
}
