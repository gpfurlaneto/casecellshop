import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { App } from '../../src/app.js';
import {
  buildTestApp,
  capturingLoggerOptions,
  createOrderViaCheckout,
  createTestPool,
  createTestWorker,
  flushHooks,
  productIdBySku,
  resetDb,
  scriptedErp,
} from '../helpers.js';
import { onlySpan, spanExporter } from '../tracing.js';

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const TRACE_ID = /^[0-9a-f]{32}$/;

let pool: pg.Pool;
let app: App['app'];
let logs: Array<Record<string, unknown>>;
let productId: number;

beforeAll(async () => {
  pool = createTestPool();
  await resetDb(pool);
  const capture = capturingLoggerOptions();
  logs = capture.logs;
  ({ app } = await buildTestApp(pool, { logger: capture.options }));
  productId = await productIdBySku(pool, 'CASE-IP15-BLK');
});
beforeEach(async () => {
  await resetDb(pool);
  logs.length = 0;
  spanExporter.reset();
});
afterAll(async () => {
  await app.close();
  await resetDb(pool);
  await pool.end();
});

describe('formato dos logs', () => {
  it('todo log tem timestamp ISO, level em texto e event', async () => {
    await app.inject({ method: 'GET', url: '/products' });
    await app.inject({ method: 'GET', url: '/nao-existe' });
    await createOrderViaCheckout(app, productId);
    await flushHooks();

    expect(logs.length).toBeGreaterThan(0);
    for (const log of logs) {
      expect(log.timestamp).toMatch(ISO);
      expect(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).toContain(log.level);
      expect(log.event).toEqual(expect.any(String));
      expect(log).not.toHaveProperty('time');
    }
  });

  it('um único log http.request por request (sem os logs automáticos do Fastify), com correlationId e traceId', async () => {
    await app.inject({
      method: 'GET',
      url: '/products?x=1',
      headers: { 'x-correlation-id': 'corr-log' },
    });
    await flushHooks();

    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      level: 'info',
      event: 'http.request',
      method: 'GET',
      route: '/products',
      path: '/products',
      statusCode: 200,
      correlationId: 'corr-log',
      durationMs: expect.any(Number),
    });
    expect(logs[0]!.traceId).toBe(onlySpan('GET /products').spanContext().traceId);
  });

  it('404 usa route "unmatched"; /metrics loga em debug', async () => {
    await app.inject({ method: 'GET', url: '/nao-existe' });
    await app.inject({ method: 'GET', url: '/metrics' });
    await flushHooks();

    expect(logs.map((l) => [l.route, l.statusCode, l.level])).toEqual([
      ['unmatched', 404, 'info'],
      ['/metrics', 200, 'debug'],
    ]);
  });

  it('logs do service (checkout.accepted) levam o traceId do request', async () => {
    await createOrderViaCheckout(app, productId, { correlationId: 'corr-checkout' });
    await flushHooks();

    const accepted = logs.find((l) => l.event === 'checkout.accepted')!;
    expect(accepted).toMatchObject({ correlationId: 'corr-checkout' });
    expect(accepted.traceId).toBe(onlySpan('POST /checkout').spanContext().traceId);
  });
});

describe('logs do worker', () => {
  it('repetem o correlationId do checkout e o traceId do mesmo trace', async () => {
    const orderId = await createOrderViaCheckout(app, productId, { correlationId: 'corr-w' });
    await flushHooks();
    const traceId = onlySpan('POST /checkout').spanContext().traceId;

    const { worker, logs: workerLogs } = createTestWorker(pool, scriptedErp(['ok']).erp);
    await worker.runOnce();

    const invoiced = workerLogs.find((l) => l.event === 'worker.invoiced')!;
    expect(invoiced).toMatchObject({ orderId, correlationId: 'corr-w', level: 'info' });
    expect(invoiced.traceId).toMatch(TRACE_ID);
    expect(invoiced.traceId).toBe(traceId);
    expect(invoiced.timestamp).toMatch(ISO);
  });
});
