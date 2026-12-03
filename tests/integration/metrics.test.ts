import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { createPgCatalogRepository } from '../../src/modules/catalog/repository.js';
import type { Metrics } from '../../src/shared/metrics.js';
import type { App } from '../../src/app.js';
import {
  buildTestApp,
  createOrderViaCheckout,
  createTestMetrics,
  createTestPool,
  createTestWorker,
  expireRetries,
  histogramCount,
  metricValue,
  productIdBySku,
  resetDb,
  scriptedErp,
} from '../helpers.js';

let pool: pg.Pool;
let productId: number;
let built: App | undefined;

beforeAll(async () => {
  pool = createTestPool();
  await resetDb(pool);
  productId = await productIdBySku(pool, 'CASE-IP15-BLK');
});
beforeEach(async () => {
  await resetDb(pool);
});
afterEach(async () => {
  await built?.app.close();
  built = undefined;
});
afterAll(async () => {
  await resetDb(pool);
  await pool.end();
});

async function testApp(overrides: Parameters<typeof buildTestApp>[1] = {}): Promise<App> {
  built = await buildTestApp(pool, overrides);
  return built;
}

function checkout(app: App['app'], key: string, items: unknown, headers = {}) {
  return app.inject({
    method: 'POST',
    url: '/checkout',
    headers: { 'idempotency-key': key, ...headers },
    payload: { items },
  });
}

describe('GET /metrics', () => {
  it('responde no formato do Prometheus com todas as métricas, inclusive as do worker', async () => {
    const metrics = createTestMetrics(pool);
    const { app } = await testApp({ metrics });
    // O worker usa o mesmo registry da API (como no server.ts).
    const { worker } = createTestWorker(pool, scriptedErp(['ok']).erp, { metrics });
    await createOrderViaCheckout(app, productId);
    await worker.runOnce();

    const res = await app.inject({ method: 'GET', url: '/metrics' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/plain/);
    for (const name of [
      'http_request_duration_seconds',
      'products_cache_total',
      'checkout_total',
      'outbox_events',
      'outbox_oldest_pending_age_seconds',
      'worker_processed_total',
      'erp_call_duration_seconds',
    ]) {
      expect(res.body).toContain(`# TYPE ${name} `);
    }
    expect(res.body).toContain('worker_processed_total{result="invoiced"} 1');
    expect(res.body).toContain('erp_call_duration_seconds_count{result="success"} 1');
  });

  it('createMetrics() inclui as métricas padrão do processo', async () => {
    const { registry } = (await import('../../src/shared/metrics.js')).createMetrics();
    expect(await registry.metrics()).toContain('process_cpu_user_seconds_total');
  });

  it('não aparece no Swagger', async () => {
    const { app } = await testApp();
    const res = await app.inject({ method: 'GET', url: '/docs/json' });
    expect(Object.keys(res.json().paths)).not.toContain('/metrics');
  });
});

describe('http_request_duration_seconds', () => {
  it('usa o template da rota, "unmatched" no 404 e deixa /metrics e /docs de fora', async () => {
    const { app, metrics } = await testApp();
    await app.inject({ method: 'GET', url: '/products' });
    await app.inject({ method: 'GET', url: '/orders/999/status' });
    await app.inject({ method: 'GET', url: '/nao-existe' });
    await app.inject({ method: 'GET', url: '/metrics' });
    await app.inject({ method: 'GET', url: '/docs/json' });

    const h = metrics.httpRequestDuration;
    expect(await histogramCount(h, { route: '/products', status_code: '200' })).toBe(1);
    expect(await histogramCount(h, { route: '/orders/:orderId/status', status_code: '404' })).toBe(
      1,
    );
    expect(await histogramCount(h, { route: 'unmatched', status_code: '404' })).toBe(1);

    const routes = (await h.get()).values.map((v) => v.labels.route);
    expect(routes).not.toContain('/metrics');
    expect(routes.some((r) => String(r).startsWith('/docs'))).toBe(false);
    // buckets padrão mais 0,3 s (SLO da vitrine)
    expect(await metrics.registry.metrics()).toContain(
      'http_request_duration_seconds_bucket{le="0.3",method="GET",route="/products",status_code="200"}',
    );
  });
});

describe('products_cache_total', () => {
  it('conta miss, hit e stale', async () => {
    let now = 1_000;
    let failing = false;
    const real = createPgCatalogRepository(pool);
    const { app, metrics } = await testApp({
      ttlMs: 100,
      now: () => now,
      repository: {
        listProducts: () =>
          failing ? Promise.reject(new Error('banco fora')) : real.listProducts(),
      },
    });

    await app.inject({ method: 'GET', url: '/products' }); // MISS
    await app.inject({ method: 'GET', url: '/products' }); // HIT
    now += 1_000;
    failing = true;
    const stale = await app.inject({ method: 'GET', url: '/products' });
    expect(stale.headers['x-cache']).toBe('STALE');

    const c = metrics.productsCache;
    expect(await metricValue(c, { result: 'miss' })).toBe(1);
    expect(await metricValue(c, { result: 'hit' })).toBe(1);
    expect(await metricValue(c, { result: 'stale' })).toBe(1);
  });
});

describe('checkout_total', () => {
  it('conta cada resultado: accepted, replayed, reused, out_of_stock, product_not_found e invalid', async () => {
    const { app, metrics } = await testApp();
    const item = [{ productId, quantity: 1 }];

    expect((await checkout(app, 'k1', item)).statusCode).toBe(202);
    expect((await checkout(app, 'k1', item)).statusCode).toBe(202); // replay
    expect((await checkout(app, 'k1', [{ productId, quantity: 2 }])).statusCode).toBe(422);
    expect((await checkout(app, 'k2', [{ productId, quantity: 1_000 }])).statusCode).toBe(409);
    expect((await checkout(app, 'k3', [{ productId: 999_999, quantity: 1 }])).statusCode).toBe(422);
    // 400: chave ausente, body inválido e productId repetido
    const noKey = await app.inject({ method: 'POST', url: '/checkout', payload: { items: item } });
    expect(noKey.statusCode).toBe(400);
    expect((await checkout(app, 'k4', [])).statusCode).toBe(400);
    expect((await checkout(app, 'k5', [...item, ...item])).statusCode).toBe(400);

    const c = metrics.checkout;
    expect(await metricValue(c, { result: 'accepted' })).toBe(1);
    expect(await metricValue(c, { result: 'replayed' })).toBe(1);
    expect(await metricValue(c, { result: 'idempotency_key_reused' })).toBe(1);
    expect(await metricValue(c, { result: 'out_of_stock' })).toBe(1);
    expect(await metricValue(c, { result: 'product_not_found' })).toBe(1);
    expect(await metricValue(c, { result: 'invalid' })).toBe(3);
    expect(await metricValue(c, { result: 'error' })).toBe(0);
  });

  it('conta error no 500', async () => {
    const { app, metrics } = await testApp({
      checkoutRepository: { createOrder: () => Promise.reject(new Error('banco fora')) },
    });
    expect((await checkout(app, 'k1', [{ productId, quantity: 1 }])).statusCode).toBe(500);
    expect(await metricValue(metrics.checkout, { result: 'error' })).toBe(1);
    expect(await metricValue(metrics.checkout, { result: 'invalid' })).toBe(0);
  });
});

describe('gauges da outbox', () => {
  async function gauges(metrics: Metrics) {
    await metrics.registry.metrics(); // um scrape: dispara o collect()
    const pending = metrics.registry.getSingleMetric('outbox_events')!;
    const age = metrics.registry.getSingleMetric('outbox_oldest_pending_age_seconds')!;
    return {
      pending: await metricValue(pending as never, { status: 'PENDENTE' }),
      dlq: await metricValue(pending as never, { status: 'DLQ' }),
      age: await metricValue(age as never),
    };
  }

  it('refletem o banco: PENDENTE (com retries agendados), DLQ e idade do pendente mais antigo', async () => {
    const { app, metrics } = await testApp();
    expect(await gauges(metrics)).toEqual({ pending: 0, dlq: 0, age: 0 });

    const a = await createOrderViaCheckout(app, productId);
    const b = await createOrderViaCheckout(app, productId);
    const c = await createOrderViaCheckout(app, productId);
    await pool.query(`UPDATE outbox SET status = 'DLQ' WHERE order_id = $1`, [a]);
    await pool.query(
      `UPDATE outbox SET created_at = now() - interval '120 seconds',
                         next_attempt_at = now() + interval '1 minute'
        WHERE order_id = $1`,
      [b],
    );
    await pool.query(`UPDATE outbox SET status = 'PROCESSADO' WHERE order_id = $1`, [c]);
    await createOrderViaCheckout(app, productId);

    const g = await gauges(metrics);
    expect(g.pending).toBe(2);
    expect(g.dlq).toBe(1);
    expect(g.age).toBeGreaterThanOrEqual(120);
    expect(g.age).toBeLessThan(180);
  });
});

describe('métricas do worker', () => {
  it('worker_processed_total e erp_call_duration_seconds por resultado', async () => {
    const { app } = await testApp();
    // pedido 1: ok; pedido 2: falha 3x (retried, retried, dlq); pedido 3: timeout (retried)
    const ok = await createOrderViaCheckout(app, productId);
    const { worker: w1, metrics } = createTestWorker(pool, scriptedErp(['ok']).erp);
    expect(await w1.runOnce()).toBe(1);
    // evento duplicado do pedido já faturado → skipped
    await pool.query(
      `INSERT INTO outbox (order_id, event_type, payload, correlation_id)
       SELECT order_id, event_type, payload, correlation_id FROM outbox WHERE order_id = $1`,
      [ok],
    );
    expect(await w1.runOnce()).toBe(1);

    await createOrderViaCheckout(app, productId);
    const failing = createTestWorker(pool, scriptedErp(['fail']).erp, { metrics });
    for (let i = 0; i < 3; i++) {
      expect(await failing.worker.runOnce()).toBe(1);
      await expireRetries(pool);
    }

    await createOrderViaCheckout(app, productId);
    const hanging = createTestWorker(pool, scriptedErp(['hang']).erp, {
      metrics,
      erpTimeoutMs: 50,
    });
    expect(await hanging.worker.runOnce()).toBe(1);

    const p = metrics.workerProcessed;
    expect(await metricValue(p, { result: 'invoiced' })).toBe(1);
    expect(await metricValue(p, { result: 'skipped' })).toBe(1);
    expect(await metricValue(p, { result: 'retried' })).toBe(3);
    expect(await metricValue(p, { result: 'dlq' })).toBe(1);

    const e = metrics.erpCallDuration;
    expect(await histogramCount(e, { result: 'success' })).toBe(1);
    expect(await histogramCount(e, { result: 'error' })).toBe(3);
    expect(await histogramCount(e, { result: 'timeout' })).toBe(1);
    // a chamada que estourou o timeout de 50 ms durou pelo menos isso
    const { values } = await e.get();
    const timeoutSum = values.find(
      (v) => v.metricName === 'erp_call_duration_seconds_sum' && v.labels.result === 'timeout',
    )!.value;
    expect(timeoutSum).toBeGreaterThanOrEqual(0.045);
  });
});
