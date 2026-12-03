import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import {
  buildTestApp,
  createOrderViaCheckout,
  createTestPool,
  createTestWorker,
  productIdBySku,
  resetDb,
  scriptedErp,
} from '../helpers.js';
import type { App } from '../../src/app.js';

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

function getStatus(orderId: number | string, headers: Record<string, string> = {}) {
  return app.inject({ method: 'GET', url: `/orders/${orderId}/status`, headers });
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

describe('GET /orders/{orderId}/status', () => {
  it('200 logo após o checkout: PAGO, sem tentativas e sem nota', async () => {
    const orderId = await createOrderViaCheckout(app, productId);

    const res = await getStatus(orderId);

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      orderId,
      status: 'PAGO',
      attempts: 0,
      invoiceId: null,
      createdAt: expect.stringMatching(ISO_DATE),
      updatedAt: expect.stringMatching(ISO_DATE),
    });
  });

  it('200 depois do faturamento: FATURADO com a nota', async () => {
    const orderId = await createOrderViaCheckout(app, productId);
    await createTestWorker(pool, scriptedErp(['ok']).erp).worker.runOnce();

    const body = (await getStatus(orderId)).json();

    expect(body).toMatchObject({
      orderId,
      status: 'FATURADO',
      attempts: 1,
      invoiceId: `NF-${orderId}`,
    });
    expect(Date.parse(body.updatedAt)).toBeGreaterThanOrEqual(Date.parse(body.createdAt));
  });

  it('após uma falha no ERP: continua PAGO, com attempts e sem expor o erro', async () => {
    const orderId = await createOrderViaCheckout(app, productId);
    await createTestWorker(pool, scriptedErp(['fail']).erp).worker.runOnce();

    const body = (await getStatus(orderId)).json();

    expect(body).toMatchObject({ status: 'PAGO', attempts: 1, invoiceId: null });
    expect(body).not.toHaveProperty('lastError');
  });

  it('404 ORDER_NOT_FOUND para pedido inexistente, com correlationId', async () => {
    const res = await getStatus(999_999, { 'x-correlation-id': 'corr-404' });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({
      error: {
        code: 'ORDER_NOT_FOUND',
        message: 'Pedido não encontrado',
        details: { orderId: 999_999 },
      },
      correlationId: 'corr-404',
    });
  });

  it.each(['abc', '0', '-1', '1.5', '2147483648'])(
    '400 VALIDATION_ERROR para id "%s"',
    async (id) => {
      const res = await getStatus(id);
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION_ERROR');
    },
  );

  it('está documentada no OpenAPI', async () => {
    const spec = (await app.inject({ method: 'GET', url: '/docs/json' })).json();
    const op = spec.paths['/orders/{orderId}/status'].get;

    expect(op.tags).toEqual(['orders']);
    expect(Object.keys(op.responses).sort()).toEqual(['200', '400', '404', '500']);
    expect(
      Object.keys(op.responses['200'].content['application/json'].schema.properties).sort(),
    ).toEqual(['attempts', 'createdAt', 'invoiceId', 'orderId', 'status', 'updatedAt']);
  });
});
