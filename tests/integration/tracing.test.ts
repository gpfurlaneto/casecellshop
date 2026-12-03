import { SpanKind, SpanStatusCode } from '@opentelemetry/api';
import type { ReadableSpan } from '@opentelemetry/sdk-trace-node';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import type { InjectOptions } from 'fastify';
import type { App } from '../../src/app.js';
import {
  buildTestApp,
  createOrderViaCheckout,
  createTestPool,
  createTestWorker,
  expireRetries,
  flushHooks,
  productIdBySku,
  resetDb,
  scriptedErp,
} from '../helpers.js';
import { finishedSpans, onlySpan, parentSpanId, spanExporter } from '../tracing.js';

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
  spanExporter.reset();
});
afterAll(async () => {
  await app.close();
  await resetDb(pool);
  await pool.end();
});

const TRACEPARENT = /^00-([0-9a-f]{32})-([0-9a-f]{16})-01$/;

function isChildOf(child: ReadableSpan, parent: ReadableSpan) {
  expect(child.spanContext().traceId).toBe(parent.spanContext().traceId);
  expect(parentSpanId(child)).toBe(parent.spanContext().spanId);
}

async function inject(options: InjectOptions) {
  const res = await app.inject(options);
  await flushHooks(); // o span HTTP termina no onResponse
  return res;
}

async function outboxTraceparent(orderId: number): Promise<string | null> {
  const { rows } = await pool.query(`SELECT traceparent FROM outbox WHERE order_id = $1`, [
    orderId,
  ]);
  return rows[0].traceparent;
}

describe('span HTTP', () => {
  it('um span SERVER por request, nomeado pelo template da rota, com método, rota e status', async () => {
    await inject({ method: 'GET', url: '/orders/999/status' });
    const span = onlySpan('GET /orders/:orderId/status');
    expect(span.kind).toBe(SpanKind.SERVER);
    expect(span.attributes).toMatchObject({
      'http.request.method': 'GET',
      'http.route': '/orders/:orderId/status',
      'http.response.status_code': 404,
      'url.path': '/orders/999/status',
    });
    expect(span.status.code).toBe(SpanStatusCode.UNSET); // 4xx não é erro do servidor
  });

  it('continua o trace do header traceparent do cliente e não devolve traceparent', async () => {
    const traceId = '4bf92f3577b34da6a3ce929d0e0e4736';
    const clientSpanId = '00f067aa0ba902b7';
    const res = await inject({
      method: 'GET',
      url: '/products',
      headers: { traceparent: `00-${traceId}-${clientSpanId}-01` },
    });
    const span = onlySpan('GET /products');
    expect(span.spanContext().traceId).toBe(traceId);
    expect(parentSpanId(span)).toBe(clientSpanId);
    expect(res.headers.traceparent).toBeUndefined();
  });

  it('sem header, cada request começa um trace novo', async () => {
    await inject({ method: 'GET', url: '/products' });
    await inject({ method: 'GET', url: '/products' });
    const [a, b] = finishedSpans('GET /products');
    expect(a!.spanContext().traceId).not.toBe(b!.spanContext().traceId);
    expect(parentSpanId(a!)).toBeUndefined();
  });

  it('rota inexistente: span com o nome só do método; /metrics e /docs não geram span', async () => {
    await inject({ method: 'GET', url: '/nao-existe' });
    await inject({ method: 'GET', url: '/metrics' });
    await inject({ method: 'GET', url: '/docs/json' });
    expect(finishedSpans().map((s) => s.name)).toEqual(['GET']);
  });

  it('500: span HTTP com status ERROR e a exceção registrada', async () => {
    const failing = await buildTestApp(pool, {
      checkoutRepository: { createOrder: () => Promise.reject(new Error('banco fora')) },
    });
    await failing.app.inject({
      method: 'POST',
      url: '/checkout',
      headers: { 'idempotency-key': 'k-500' },
      payload: { items: [{ productId, quantity: 1 }] },
    });
    await flushHooks();
    await failing.app.close();

    const http = onlySpan('POST /checkout');
    expect(http.status.code).toBe(SpanStatusCode.ERROR);
    expect(http.events.map((e) => e.name)).toContain('exception');
    expect(onlySpan('checkout.create').status.code).toBe(SpanStatusCode.ERROR);
  });
});

describe('spans do catálogo', () => {
  it('MISS: catalog.list → catalog.cache (MISS) → catalog.db, filhos do span HTTP', async () => {
    const { app: fresh } = await buildTestApp(pool);
    await fresh.inject({ method: 'GET', url: '/products' });
    await flushHooks();

    const http = onlySpan('GET /products');
    const list = onlySpan('catalog.list');
    const cache = onlySpan('catalog.cache');
    const db = onlySpan('catalog.db');
    isChildOf(list, http);
    isChildOf(cache, list);
    isChildOf(db, cache);
    expect(cache.attributes['cache.result']).toBe('MISS');
    expect(db.attributes['catalog.products']).toBe(8);

    // HIT: sem catalog.db
    spanExporter.reset();
    await fresh.inject({ method: 'GET', url: '/products' });
    await flushHooks();
    expect(onlySpan('catalog.cache').attributes['cache.result']).toBe('HIT');
    expect(finishedSpans('catalog.db')).toHaveLength(0);
    await fresh.close();
  });
});

describe('spans do checkout e traceparent na outbox', () => {
  it('checkout.create e checkout.reserve_stock com order.id e resultado; outbox guarda o contexto do checkout.create', async () => {
    const res = await inject({
      method: 'POST',
      url: '/checkout',
      headers: { 'idempotency-key': 'k-trace' },
      payload: { items: [{ productId, quantity: 1 }] },
    });
    const orderId = res.json().orderId;

    const http = onlySpan('POST /checkout');
    const create = onlySpan('checkout.create');
    const reserve = onlySpan('checkout.reserve_stock');
    isChildOf(create, http);
    isChildOf(reserve, create);
    expect(create.attributes).toMatchObject({ 'order.id': orderId, 'checkout.result': 'accepted' });
    expect(reserve.attributes).toMatchObject({ 'order.id': orderId, 'stock.result': 'reserved' });

    const traceparent = await outboxTraceparent(orderId);
    const [, traceId, spanId] = traceparent!.match(TRACEPARENT)!;
    expect(traceId).toBe(create.spanContext().traceId);
    expect(spanId).toBe(create.spanContext().spanId);
  });

  it('sem estoque: resultado out_of_stock nos dois spans, sem marcar erro', async () => {
    await inject({
      method: 'POST',
      url: '/checkout',
      headers: { 'idempotency-key': 'k-oos' },
      payload: { items: [{ productId, quantity: 1_000 }] },
    });
    const create = onlySpan('checkout.create');
    const reserve = onlySpan('checkout.reserve_stock');
    expect(create.attributes).toMatchObject({
      'checkout.result': 'out_of_stock',
      'product.id': productId,
    });
    expect(reserve.attributes).toMatchObject({
      'stock.result': 'out_of_stock',
      'product.id': productId,
    });
    for (const span of [create, reserve, onlySpan('POST /checkout')]) {
      expect(span.status.code).toBe(SpanStatusCode.UNSET);
    }
  });

  it('replay: checkout.result replayed com o order.id, sem nova linha na outbox', async () => {
    const request = {
      method: 'POST' as const,
      url: '/checkout',
      headers: { 'idempotency-key': 'k-replay' },
      payload: { items: [{ productId, quantity: 1 }] },
    };
    const orderId = (await inject(request)).json().orderId;
    spanExporter.reset();
    await inject(request);
    expect(onlySpan('checkout.create').attributes).toMatchObject({
      'order.id': orderId,
      'checkout.result': 'replayed',
    });
    expect(finishedSpans('checkout.reserve_stock')).toHaveLength(0);
  });
});

describe('worker no mesmo trace do request', () => {
  it('worker.process é filho do checkout.create; erp.invoice é filho do worker.process', async () => {
    const orderId = await createOrderViaCheckout(app, productId);
    await flushHooks();
    const create = onlySpan('checkout.create');

    const { worker } = createTestWorker(pool, scriptedErp(['ok']).erp);
    await worker.runOnce();

    const process = onlySpan('worker.process');
    const erp = onlySpan('erp.invoice');
    isChildOf(process, create);
    isChildOf(erp, process);
    expect(process.kind).toBe(SpanKind.CONSUMER);
    expect(erp.kind).toBe(SpanKind.CLIENT);
    expect(process.attributes).toMatchObject({
      'order.id': orderId,
      'worker.attempt': 1,
      'worker.result': 'invoiced',
      'erp.invoice_id': `NF-${orderId}`,
    });
    expect(erp.attributes).toMatchObject({ 'order.id': orderId, 'erp.result': 'success' });
    expect(process.status.code).toBe(SpanStatusCode.UNSET);
  });

  it('retries: um worker.process por tentativa, todos filhos do checkout.create, com erro e código', async () => {
    const orderId = await createOrderViaCheckout(app, productId);
    await flushHooks();
    const create = onlySpan('checkout.create');

    const { worker } = createTestWorker(pool, scriptedErp(['fail']).erp);
    for (let i = 0; i < 3; i++) {
      await worker.runOnce();
      await expireRetries(pool);
    }

    const processes = finishedSpans('worker.process');
    expect(processes.map((s) => s.attributes['worker.result'])).toEqual([
      'retried',
      'retried',
      'dlq',
    ]);
    expect(processes.map((s) => s.attributes['worker.attempt'])).toEqual([1, 2, 3]);
    for (const span of [...processes, ...finishedSpans('erp.invoice')]) {
      expect(span.attributes['order.id']).toBe(orderId);
      expect(span.attributes['error.code']).toBe('ERP_UNAVAILABLE');
      expect(span.status.code).toBe(SpanStatusCode.ERROR);
      expect(span.status.message).toMatch(/^ERP_UNAVAILABLE: /);
    }
    for (const span of processes) isChildOf(span, create);
    expect(finishedSpans('erp.invoice').map((s) => s.attributes['erp.result'])).toEqual([
      'error',
      'error',
      'error',
    ]);
  });

  it('timeout do ERP: erp.result timeout e código ERP_TIMEOUT', async () => {
    await createOrderViaCheckout(app, productId);
    const { worker } = createTestWorker(pool, scriptedErp(['hang']).erp, { erpTimeoutMs: 50 });
    await worker.runOnce();

    const erp = onlySpan('erp.invoice');
    expect(erp.attributes).toMatchObject({ 'erp.result': 'timeout', 'error.code': 'ERP_TIMEOUT' });
    expect(onlySpan('worker.process').attributes['error.code']).toBe('ERP_TIMEOUT');
  });

  it('evento sem traceparent (anterior à Fase 4) gera um trace novo; outbox vazia não gera span', async () => {
    const { worker } = createTestWorker(pool, scriptedErp(['ok']).erp);
    await worker.runOnce();
    expect(finishedSpans()).toHaveLength(0);

    const orderId = await createOrderViaCheckout(app, productId);
    await pool.query(`UPDATE outbox SET traceparent = NULL WHERE order_id = $1`, [orderId]);
    spanExporter.reset();
    await worker.runOnce();
    const process = onlySpan('worker.process');
    expect(parentSpanId(process)).toBeUndefined();
    expect(process.attributes['worker.result']).toBe('invoiced');
  });

  it('pedido já faturado: worker.result skipped, sem erp.invoice', async () => {
    const orderId = await createOrderViaCheckout(app, productId);
    await pool.query(
      `INSERT INTO outbox (order_id, event_type, payload, correlation_id, traceparent)
       SELECT order_id, event_type, payload, correlation_id, traceparent
         FROM outbox WHERE order_id = $1`,
      [orderId],
    );
    const { worker } = createTestWorker(pool, scriptedErp(['ok']).erp);
    await worker.runOnce();
    expect(finishedSpans('worker.process').map((s) => s.attributes['worker.result'])).toEqual([
      'invoiced',
      'skipped',
    ]);
    expect(finishedSpans('erp.invoice')).toHaveLength(1);
  });
});
