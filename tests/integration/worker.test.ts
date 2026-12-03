import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import {
  buildTestApp,
  createOrderViaCheckout,
  createTestPool,
  createTestWorker,
  expireRetries,
  productIdBySku,
  resetDb,
  scriptedErp,
} from '../helpers.js';
import type { App } from '../../src/app.js';
import type { ErpClient } from '../../src/modules/erp/client.js';

let pool: pg.Pool;
let app: App['app'];
let productId: number;

beforeAll(async () => {
  pool = createTestPool();
  await resetDb(pool);
  ({ app } = await buildTestApp(pool));
  productId = await productIdBySku(pool, 'CASE-IP15-BLK');
});
beforeEach(async () => {
  await resetDb(pool);
});
afterAll(async () => {
  await app.close();
  await resetDb(pool);
  await pool.end();
});

async function orderRow(orderId: number) {
  const { rows } = await pool.query(
    `SELECT status, attempts, last_error, invoice_id FROM orders WHERE id = $1`,
    [orderId],
  );
  return rows[0];
}

async function outboxRows(orderId: number) {
  const { rows } = await pool.query(
    `SELECT status, attempts, last_error, processed_at, next_attempt_at > now() AS "scheduledInFuture"
       FROM outbox WHERE order_id = $1 ORDER BY id`,
    [orderId],
  );
  return rows;
}

function logsOf(logs: Array<Record<string, unknown>>, event: string) {
  return logs.filter((l) => l.event === event);
}

describe('worker — ERP ok', () => {
  it('fatura o pedido: FATURADO com a nota, outbox PROCESSADO e log com correlationId', async () => {
    const orderId = await createOrderViaCheckout(app, productId, {
      quantity: 2,
      correlationId: 'corr-worker-ok',
    });
    const { erp, calls } = scriptedErp(['ok']);
    const { worker, logs } = createTestWorker(pool, erp);

    expect(await worker.runOnce()).toBe(1);

    expect(await orderRow(orderId)).toEqual({
      status: 'FATURADO',
      attempts: 1,
      last_error: null,
      invoice_id: `NF-${orderId}`,
    });
    const [event] = await outboxRows(orderId);
    expect(event).toMatchObject({ status: 'PROCESSADO', attempts: 1, last_error: null });
    expect(event.processed_at).toBeInstanceOf(Date);

    // O ERP recebe orderId como chave idempotente e o payload da outbox.
    expect(calls).toHaveLength(1);
    expect(calls[0]!.idempotencyKey).toBe(String(orderId));
    expect(calls[0]!.payload).toMatchObject({ orderId, totalCents: 2 * 7990 });

    expect(logsOf(logs, 'worker.invoiced')).toEqual([
      expect.objectContaining({
        orderId,
        correlationId: 'corr-worker-ok',
        invoiceId: `NF-${orderId}`,
        attempt: 1,
      }),
    ]);
  });

  it('sem eventos pendentes, runOnce devolve 0 e não chama o ERP', async () => {
    const { erp, calls } = scriptedErp(['ok']);
    const { worker } = createTestWorker(pool, erp);
    expect(await worker.runOnce()).toBe(0);
    expect(calls).toHaveLength(0);
  });

  it('processa no máximo batchSize eventos por ciclo', async () => {
    for (let i = 0; i < 3; i++) await createOrderViaCheckout(app, productId);
    const { erp } = scriptedErp(['ok']);
    const { worker } = createTestWorker(pool, erp, { batchSize: 2 });

    expect(await worker.runOnce()).toBe(2);
    expect(await worker.runOnce()).toBe(1);
    expect(await worker.runOnce()).toBe(0);
  });
});

describe('worker — falhas, retry e DLQ', () => {
  it('falha no ERP: retry agendado, attempts incrementado e last_error com o código', async () => {
    const orderId = await createOrderViaCheckout(app, productId, { correlationId: 'corr-retry' });
    const { erp } = scriptedErp(['fail']);
    const { worker, logs } = createTestWorker(pool, erp);

    expect(await worker.runOnce()).toBe(1);

    expect(await orderRow(orderId)).toEqual({
      status: 'PAGO',
      attempts: 1,
      last_error: 'ERP_UNAVAILABLE: ERP indisponível (teste)',
      invoice_id: null,
    });
    expect(await outboxRows(orderId)).toEqual([
      expect.objectContaining({
        status: 'PENDENTE',
        attempts: 1,
        last_error: 'ERP_UNAVAILABLE: ERP indisponível (teste)',
        processed_at: null,
        scheduledInFuture: true,
      }),
    ]);
    expect(logsOf(logs, 'worker.retry_scheduled')).toEqual([
      expect.objectContaining({
        orderId,
        correlationId: 'corr-retry',
        attempt: 1,
        errorCode: 'ERP_UNAVAILABLE',
      }),
    ]);
  });

  it('evento com next_attempt_at no futuro não é processado', async () => {
    await createOrderViaCheckout(app, productId);
    const { erp, calls } = scriptedErp(['fail']);
    const { worker } = createTestWorker(pool, erp);

    expect(await worker.runOnce()).toBe(1);
    expect(await worker.runOnce()).toBe(0); // retry agendado para daqui a 1 min
    expect(calls).toHaveLength(1);
  });

  it('falha e depois sucesso: FATURADO na 2ª tentativa, last_error mantido como histórico', async () => {
    const orderId = await createOrderViaCheckout(app, productId);
    const { erp, calls } = scriptedErp(['fail', 'ok']);
    const { worker, logs } = createTestWorker(pool, erp);

    await worker.runOnce();
    await expireRetries(pool);
    expect(await worker.runOnce()).toBe(1);

    expect(calls).toHaveLength(2);
    expect(await orderRow(orderId)).toEqual({
      status: 'FATURADO',
      attempts: 2,
      last_error: 'ERP_UNAVAILABLE: ERP indisponível (teste)',
      invoice_id: `NF-${orderId}`,
    });
    expect(await outboxRows(orderId)).toEqual([
      expect.objectContaining({ status: 'PROCESSADO', attempts: 2 }),
    ]);
    expect(logsOf(logs, 'worker.invoiced')).toEqual([expect.objectContaining({ attempt: 2 })]);
  });

  it('3 falhas: evento na DLQ, pedido continua PAGO e não é mais processado', async () => {
    const orderId = await createOrderViaCheckout(app, productId, { correlationId: 'corr-dlq' });
    const { erp, calls } = scriptedErp(['fail']);
    const { worker, logs } = createTestWorker(pool, erp);

    for (let i = 0; i < 3; i++) {
      expect(await worker.runOnce()).toBe(1);
      await expireRetries(pool);
    }
    expect(await worker.runOnce()).toBe(0);

    expect(calls).toHaveLength(3);
    expect(await orderRow(orderId)).toEqual({
      status: 'PAGO',
      attempts: 3,
      last_error: 'ERP_UNAVAILABLE: ERP indisponível (teste)',
      invoice_id: null,
    });
    expect(await outboxRows(orderId)).toEqual([
      expect.objectContaining({ status: 'DLQ', attempts: 3, processed_at: null }),
    ]);
    expect(logsOf(logs, 'worker.retry_scheduled').map((l) => l.attempt)).toEqual([1, 2]);
    expect(logsOf(logs, 'worker.dlq')).toEqual([
      expect.objectContaining({
        orderId,
        correlationId: 'corr-dlq',
        attempt: 3,
        errorCode: 'ERP_UNAVAILABLE',
      }),
    ]);
  });

  it('timeout do ERP: retry com o código ERP_TIMEOUT', async () => {
    const orderId = await createOrderViaCheckout(app, productId);
    const { erp } = scriptedErp(['hang']);
    const { worker, logs } = createTestWorker(pool, erp, { erpTimeoutMs: 100 });

    expect(await worker.runOnce()).toBe(1);

    const order = await orderRow(orderId);
    expect(order).toMatchObject({ status: 'PAGO', attempts: 1 });
    expect(order.last_error).toBe('ERP_TIMEOUT: sem resposta em 100 ms');
    expect(await outboxRows(orderId)).toEqual([
      expect.objectContaining({ status: 'PENDENTE', attempts: 1, last_error: order.last_error }),
    ]);
    expect(logsOf(logs, 'worker.retry_scheduled')).toEqual([
      expect.objectContaining({ errorCode: 'ERP_TIMEOUT', attempt: 1 }),
    ]);
  });
});

describe('worker — idempotência e concorrência', () => {
  it('evento duplicado não fatura duas vezes: o ERP é chamado uma única vez', async () => {
    const orderId = await createOrderViaCheckout(app, productId);
    await pool.query(
      `INSERT INTO outbox (order_id, event_type, payload, correlation_id)
       SELECT order_id, event_type, payload, correlation_id FROM outbox WHERE order_id = $1`,
      [orderId],
    );
    const { erp, calls } = scriptedErp(['ok']);
    const { worker, logs } = createTestWorker(pool, erp);

    expect(await worker.runOnce()).toBe(2);

    expect(calls).toHaveLength(1);
    expect(await orderRow(orderId)).toMatchObject({
      status: 'FATURADO',
      attempts: 1,
      invoice_id: `NF-${orderId}`,
    });
    const events = await outboxRows(orderId);
    expect(events.map((e) => e.status)).toEqual(['PROCESSADO', 'PROCESSADO']);
    expect(logsOf(logs, 'worker.invoiced')).toHaveLength(1);
    expect(logsOf(logs, 'worker.skipped_already_invoiced')).toEqual([
      expect.objectContaining({ orderId }),
    ]);
  });

  it('dois workers simultâneos não processam o mesmo evento (SKIP LOCKED)', async () => {
    const orderIds: number[] = [];
    for (let i = 0; i < 6; i++) orderIds.push(await createOrderViaCheckout(app, productId));
    // O ERP demora: enquanto um worker segura uma linha, o outro precisa pular para a próxima.
    const { erp, calls } = scriptedErp(['ok'], 50);
    const a = createTestWorker(pool, erp);
    const b = createTestWorker(pool, erp);

    const [processedA, processedB] = await Promise.all([a.worker.runOnce(), b.worker.runOnce()]);

    expect(processedA + processedB).toBe(6);
    expect(processedA).toBeGreaterThan(0);
    expect(processedB).toBeGreaterThan(0);
    expect(calls.map((c) => Number(c.idempotencyKey)).sort((x, y) => x - y)).toEqual(orderIds);
    const { rows } = await pool.query(
      `SELECT count(*)::int AS n FROM orders WHERE status = 'FATURADO' AND attempts = 1`,
    );
    expect(rows[0].n).toBe(6);
  });
});

describe('worker — SKIP LOCKED', () => {
  it('um evento preso no ERP não bloqueia o outro worker: ele pula a linha travada', async () => {
    const stuckOrderId = await createOrderViaCheckout(app, productId);
    const otherIds: number[] = [];
    for (let i = 0; i < 3; i++) otherIds.push(await createOrderViaCheckout(app, productId));

    // ERP que segura a chamada do primeiro pedido até o teste liberar.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const calls: string[] = [];
    const erp: ErpClient = {
      async invoice(request) {
        calls.push(request.idempotencyKey);
        if (request.idempotencyKey === String(stuckOrderId)) await gate;
        return { invoiceId: `NF-${request.idempotencyKey}` };
      },
    };
    const a = createTestWorker(pool, erp, { batchSize: 1, erpTimeoutMs: 10_000 });
    const b = createTestWorker(pool, erp, { erpTimeoutMs: 10_000 });

    const runA = a.worker.runOnce(); // trava o evento do primeiro pedido e espera o ERP
    await waitFor(() => calls.length === 1);

    // Sem SKIP LOCKED, o worker B ficaria esperando o lock do A e não terminaria.
    const resultB = await Promise.race([
      b.worker.runOnce(),
      new Promise((resolve) => setTimeout(() => resolve('bloqueado'), 2_000)),
    ]);
    expect(resultB).toBe(3);
    for (const id of otherIds) expect((await orderRow(id)).status).toBe('FATURADO');
    expect((await orderRow(stuckOrderId)).status).toBe('PAGO');

    release();
    expect(await runA).toBe(1);
    expect((await orderRow(stuckOrderId)).status).toBe('FATURADO');
  });
});

describe('worker — loop', () => {
  it('start processa os eventos sozinho; stop espera o evento em andamento terminar', async () => {
    const orderId = await createOrderViaCheckout(app, productId);
    const { erp, calls } = scriptedErp(['ok'], 100);
    const { worker, logs } = createTestWorker(pool, erp);

    worker.start();
    await waitFor(() => calls.length === 1);
    await worker.stop(); // a chamada ao ERP ainda está em andamento

    expect((await orderRow(orderId)).status).toBe('FATURADO');
    expect(logsOf(logs, 'worker.stopped')).toHaveLength(1);
  });

  it('erro no ciclo é logado e o loop continua', async () => {
    const orderId = await createOrderViaCheckout(app, productId);
    const { erp } = scriptedErp(['ok']);
    let failures = 1;
    const flakyPool = {
      connect: () =>
        failures-- > 0 ? Promise.reject(new Error('conexão recusada (teste)')) : pool.connect(),
    } as unknown as pg.Pool;
    const { worker, logs } = createTestWorker(flakyPool, erp);

    worker.start();
    await waitFor(() => logsOf(logs, 'worker.invoiced').length === 1);
    await worker.stop();

    expect(logsOf(logs, 'worker.cycle_error')).toHaveLength(1);
    expect((await orderRow(orderId)).status).toBe('FATURADO');
  });
});

async function waitFor(condition: () => boolean, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('condição não atingida a tempo');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
