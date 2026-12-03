import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { createPgCatalogRepository } from '../../src/modules/catalog/repository.js';
import { buildTestApp, countingRepository, createTestPool, resetDb } from '../helpers.js';

let pool: pg.Pool;
/** sku → id, lido do banco (o id é gerado pela sequence). */
let ids: Record<string, number>;

beforeAll(async () => {
  pool = createTestPool();
  await resetDb(pool);
  const { rows } = await pool.query<{ id: number; sku: string }>('SELECT id, sku FROM products');
  ids = Object.fromEntries(rows.map((r) => [r.sku, r.id]));
});
beforeEach(async () => {
  await resetDb(pool);
});
afterAll(async () => {
  await resetDb(pool); // deixa o banco como o seed para os outros arquivos de teste
  await pool.end();
});

function id(sku: string): number {
  const value = ids[sku];
  if (value === undefined) throw new Error(`sku desconhecido no seed: ${sku}`);
  return value;
}

async function stockOf(sku: string): Promise<number> {
  const { rows } = await pool.query<{ available: number }>(
    'SELECT available FROM stock WHERE product_id = $1',
    [id(sku)],
  );
  return rows[0]!.available;
}

async function count(table: 'orders' | 'order_items' | 'outbox'): Promise<number> {
  const { rows } = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`);
  return rows[0]!.n;
}

type Items = Array<{ productId: number; quantity: number }>;

function postCheckout(
  app: Awaited<ReturnType<typeof buildTestApp>>['app'],
  items: unknown,
  key: string | null = randomUUID(),
  extraHeaders: Record<string, string> = {},
) {
  return app.inject({
    method: 'POST',
    url: '/checkout',
    headers: { ...(key === null ? {} : { 'idempotency-key': key }), ...extraHeaders },
    payload: { items },
  });
}

describe('POST /checkout — pedido aceito', () => {
  it('202 com orderId e PAGO, Location, estoque decrementado, itens com preço e linha na outbox', async () => {
    const { app } = await buildTestApp(pool);
    const items: Items = [
      { productId: id('CASE-IP15-CLR'), quantity: 1 },
      { productId: id('CASE-IP15-BLK'), quantity: 2 },
    ];

    const res = await postCheckout(app, items, 'key-ok', { 'x-correlation-id': 'corr-ok' });

    expect(res.statusCode).toBe(202);
    const body = res.json();
    expect(body).toEqual({ orderId: expect.any(Number), status: 'PAGO' });
    expect(res.headers.location).toBe(`/orders/${body.orderId}/status`);
    expect(res.headers['idempotent-replayed']).toBeUndefined();

    expect(await stockOf('CASE-IP15-BLK')).toBe(25 - 2);
    expect(await stockOf('CASE-IP15-CLR')).toBe(40 - 1);

    const { rows: orders } = await pool.query(
      `SELECT idempotency_key, request_hash, status, total_cents, correlation_id
         FROM orders WHERE id = $1`,
      [body.orderId],
    );
    const totalCents = 2 * 7990 + 1 * 4990;
    expect(orders).toEqual([
      {
        idempotency_key: 'key-ok',
        request_hash: expect.stringMatching(/^[0-9a-f]{64}$/),
        status: 'PAGO',
        total_cents: totalCents,
        correlation_id: 'corr-ok',
      },
    ]);

    const { rows: orderItems } = await pool.query(
      `SELECT product_id, quantity, unit_price_cents FROM order_items
        WHERE order_id = $1 ORDER BY product_id`,
      [body.orderId],
    );
    expect(orderItems).toEqual(
      [
        { product_id: id('CASE-IP15-BLK'), quantity: 2, unit_price_cents: 7990 },
        { product_id: id('CASE-IP15-CLR'), quantity: 1, unit_price_cents: 4990 },
      ].sort((a, b) => a.product_id - b.product_id),
    );

    const { rows: outbox } = await pool.query(
      `SELECT order_id, event_type, payload, status, attempts, correlation_id, traceparent
         FROM outbox`,
    );
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toEqual({
      order_id: body.orderId,
      event_type: 'ORDER_PAID',
      payload: {
        orderId: body.orderId,
        items: expect.arrayContaining([
          {
            productId: id('CASE-IP15-BLK'),
            sku: 'CASE-IP15-BLK',
            quantity: 2,
            unitPriceCents: 7990,
          },
          {
            productId: id('CASE-IP15-CLR'),
            sku: 'CASE-IP15-CLR',
            quantity: 1,
            unitPriceCents: 4990,
          },
        ]),
        totalCents,
      },
      status: 'PENDENTE',
      attempts: 0,
      correlation_id: 'corr-ok',
      // Contexto W3C do span checkout.create (Fase 4): o worker continua o mesmo trace.
      traceparent: expect.stringMatching(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/),
    });
    // itens do payload em ordem crescente de productId
    const payloadIds = outbox[0].payload.items.map((i: { productId: number }) => i.productId);
    expect(payloadIds).toEqual([...payloadIds].sort((a, b) => a - b));

    await app.close();
  });

  it('aceita comprar exatamente o estoque disponível (estoque vai a 0)', async () => {
    const { app } = await buildTestApp(pool);
    const res = await postCheckout(app, [{ productId: id('CASE-IP16PM-BLK'), quantity: 3 }]);
    expect(res.statusCode).toBe(202);
    expect(await stockOf('CASE-IP16PM-BLK')).toBe(0);
    await app.close();
  });
});

describe('POST /checkout — recusas (nada é gravado)', () => {
  it('409 OUT_OF_STOCK quando a quantidade passa do estoque', async () => {
    const { app } = await buildTestApp(pool);
    const res = await postCheckout(app, [{ productId: id('CASE-IP16PM-BLK'), quantity: 4 }], 'k', {
      'x-correlation-id': 'corr-409',
    });

    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({
      error: {
        code: 'OUT_OF_STOCK',
        message: 'Estoque insuficiente para o produto',
        details: { productId: id('CASE-IP16PM-BLK') },
      },
      correlationId: 'corr-409',
    });
    expect(await stockOf('CASE-IP16PM-BLK')).toBe(3);
    expect(await count('orders')).toBe(0);
    expect(await count('order_items')).toBe(0);
    expect(await count('outbox')).toBe(0);
    await app.close();
  });

  it('409 para produto com estoque 0', async () => {
    const { app } = await buildTestApp(pool);
    const res = await postCheckout(app, [{ productId: id('CASE-A55-PNK'), quantity: 1 }]);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.details).toEqual({ productId: id('CASE-A55-PNK') });
    await app.close();
  });

  it('rollback de todos os itens quando um deles não tem estoque', async () => {
    const { app } = await buildTestApp(pool);
    // IP15-BLK tem o menor id e é baixado primeiro; IP16PM-BLK (estoque 3) falha depois.
    const res = await postCheckout(app, [
      { productId: id('CASE-IP16PM-BLK'), quantity: 5 },
      { productId: id('CASE-IP15-BLK'), quantity: 1 },
      { productId: id('CASE-S24-CLR'), quantity: 2 },
    ]);

    expect(res.statusCode).toBe(409);
    expect(res.json().error.details).toEqual({ productId: id('CASE-IP16PM-BLK') });
    expect(await stockOf('CASE-IP15-BLK')).toBe(25);
    expect(await stockOf('CASE-S24-CLR')).toBe(30);
    expect(await stockOf('CASE-IP16PM-BLK')).toBe(3);
    expect(await count('orders')).toBe(0);
    expect(await count('order_items')).toBe(0);
    expect(await count('outbox')).toBe(0);
    await app.close();
  });

  it('409 para produto sem linha em stock', async () => {
    await pool.query('DELETE FROM stock WHERE product_id = $1', [id('CASE-MG84-RED')]);
    const { app } = await buildTestApp(pool);
    const res = await postCheckout(app, [{ productId: id('CASE-MG84-RED'), quantity: 1 }]);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('OUT_OF_STOCK');
    expect(await count('orders')).toBe(0);
    await app.close();
  });

  it('422 PRODUCT_NOT_FOUND lista todos os produtos inexistentes e não baixa estoque', async () => {
    const { app } = await buildTestApp(pool);
    const res = await postCheckout(app, [
      { productId: 999_999, quantity: 1 },
      { productId: id('CASE-IP15-BLK'), quantity: 1 },
      { productId: 888_888, quantity: 1 },
    ]);

    expect(res.statusCode).toBe(422);
    expect(res.json().error).toEqual({
      code: 'PRODUCT_NOT_FOUND',
      message: 'Produto não encontrado',
      details: { productIds: [888_888, 999_999] },
    });
    expect(await stockOf('CASE-IP15-BLK')).toBe(25);
    expect(await count('orders')).toBe(0);
    await app.close();
  });

  it('um checkout recusado não prende a chave: repetir com a mesma chave tenta de novo', async () => {
    const { app } = await buildTestApp(pool);
    const items = [{ productId: id('CASE-IP16PM-BLK'), quantity: 3 }];
    await pool.query('UPDATE stock SET available = 0 WHERE product_id = $1', [items[0]!.productId]);

    expect((await postCheckout(app, items, 'retry-key')).statusCode).toBe(409);

    await pool.query('UPDATE stock SET available = 3 WHERE product_id = $1', [items[0]!.productId]);
    const retry = await postCheckout(app, items, 'retry-key');
    expect(retry.statusCode).toBe(202);
    expect(retry.headers['idempotent-replayed']).toBeUndefined();
    await app.close();
  });
});

describe('POST /checkout — validação (400)', () => {
  it('sem Idempotency-Key → 400 IDEMPOTENCY_KEY_REQUIRED', async () => {
    const { app } = await buildTestApp(pool);
    const res = await postCheckout(app, [{ productId: id('CASE-IP15-BLK'), quantity: 1 }], null, {
      'x-correlation-id': 'corr-400',
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({
      error: {
        code: 'IDEMPOTENCY_KEY_REQUIRED',
        message: 'O header Idempotency-Key é obrigatório',
      },
      correlationId: 'corr-400',
    });
    expect(await count('orders')).toBe(0);
    await app.close();
  });

  it('Idempotency-Key vazia → 400 IDEMPOTENCY_KEY_REQUIRED', async () => {
    const { app } = await buildTestApp(pool);
    const res = await postCheckout(app, [{ productId: id('CASE-IP15-BLK'), quantity: 1 }], '');
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    await app.close();
  });

  it.each([
    ['com espaço', 'tem espaço'],
    ['longa demais', 'a'.repeat(129)],
  ])('Idempotency-Key inválida (%s) → 400 VALIDATION_ERROR', async (_label, key) => {
    const { app } = await buildTestApp(pool);
    const res = await postCheckout(app, [{ productId: id('CASE-IP15-BLK'), quantity: 1 }], key);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION_ERROR');
    await app.close();
  });

  it.each([
    ['items vazio', []],
    ['quantity 0', [{ productId: 1, quantity: 0 }]],
    ['quantity negativa', [{ productId: 1, quantity: -1 }]],
    ['quantity fracionária', [{ productId: 1, quantity: 1.5 }]],
    ['productId ausente', [{ quantity: 1 }]],
    ['productId não numérico', [{ productId: 'CASE-IP15-BLK', quantity: 1 }]],
    ['productId acima do INTEGER do Postgres', [{ productId: 2_147_483_648, quantity: 1 }]],
    ['items não é array', 'x'],
  ])('body inválido (%s) → 400 VALIDATION_ERROR', async (_label, items) => {
    const { app } = await buildTestApp(pool);
    const res = await postCheckout(app, items);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION_ERROR');
    expect(await count('orders')).toBe(0);
    await app.close();
  });

  it('productId repetido em items → 400 VALIDATION_ERROR com os ids repetidos', async () => {
    const { app } = await buildTestApp(pool);
    const p = id('CASE-IP15-BLK');
    const res = await postCheckout(app, [
      { productId: p, quantity: 2 },
      { productId: p, quantity: 3 },
    ]);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION_ERROR');
    expect(res.json().error.details).toEqual({ productIds: [p] });
    expect(await stockOf('CASE-IP15-BLK')).toBe(25);
    await app.close();
  });

  it('campos desconhecidos no body são ignorados', async () => {
    const { app } = await buildTestApp(pool);
    const res = await app.inject({
      method: 'POST',
      url: '/checkout',
      headers: { 'idempotency-key': randomUUID() },
      payload: {
        items: [{ productId: id('CASE-IP15-BLK'), quantity: 1, priceCents: 1 }],
        coupon: 'X',
      },
    });
    expect(res.statusCode).toBe(202);
    const { rows } = await pool.query('SELECT unit_price_cents FROM order_items');
    expect(rows).toEqual([{ unit_price_cents: 7990 }]); // preço vem do banco
    await app.close();
  });
});

describe('POST /checkout — idempotência', () => {
  it('mesma chave e mesmo body → 202 com o mesmo pedido, Idempotent-Replayed e nada novo gravado', async () => {
    const { app } = await buildTestApp(pool);
    const items: Items = [
      { productId: id('CASE-IP15-BLK'), quantity: 1 },
      { productId: id('CASE-S24-CLR'), quantity: 2 },
    ];

    const first = await postCheckout(app, items, 'same-key');
    // mesmo pedido com os itens em outra ordem: mesmo hash canônico
    const second = await postCheckout(app, [...items].reverse(), 'same-key');

    expect(first.statusCode).toBe(202);
    expect(second.statusCode).toBe(202);
    expect(second.json()).toEqual(first.json());
    expect(second.headers.location).toBe(first.headers.location);
    expect(second.headers['idempotent-replayed']).toBe('true');
    expect(await count('orders')).toBe(1);
    expect(await count('outbox')).toBe(1);
    expect(await stockOf('CASE-IP15-BLK')).toBe(24);
    expect(await stockOf('CASE-S24-CLR')).toBe(28);
    await app.close();
  });

  it('replay devolve o status atual do pedido', async () => {
    const { app } = await buildTestApp(pool);
    const items = [{ productId: id('CASE-IP15-BLK'), quantity: 1 }];
    const first = await postCheckout(app, items, 'status-key');
    await pool.query(`UPDATE orders SET status = 'FATURADO' WHERE id = $1`, [first.json().orderId]);

    const replay = await postCheckout(app, items, 'status-key');
    expect(replay.statusCode).toBe(202);
    expect(replay.json()).toEqual({ orderId: first.json().orderId, status: 'FATURADO' });
    await app.close();
  });

  it('mesma chave com body diferente → 422 IDEMPOTENCY_KEY_REUSED, sem gravar nada', async () => {
    const { app } = await buildTestApp(pool);
    await postCheckout(app, [{ productId: id('CASE-IP15-BLK'), quantity: 1 }], 'reused-key');

    const res = await postCheckout(
      app,
      [{ productId: id('CASE-IP15-BLK'), quantity: 2 }],
      'reused-key',
    );
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toEqual({
      code: 'IDEMPOTENCY_KEY_REUSED',
      message: 'Esta Idempotency-Key já foi usada com um body diferente',
    });
    expect(await count('orders')).toBe(1);
    expect(await stockOf('CASE-IP15-BLK')).toBe(24);
    await app.close();
  });

  it('chave reutilizada tem precedência sobre produto inexistente', async () => {
    const { app } = await buildTestApp(pool);
    await postCheckout(app, [{ productId: id('CASE-IP15-BLK'), quantity: 1 }], 'prec-key');
    const res = await postCheckout(app, [{ productId: 999_999, quantity: 1 }], 'prec-key');
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    await app.close();
  });
});

describe('POST /checkout — cache do catálogo', () => {
  it('checkout aceito invalida o cache: o próximo GET /products é MISS e mostra o estoque novo', async () => {
    const { repository, counter } = countingRepository(createPgCatalogRepository(pool));
    const { app } = await buildTestApp(pool, { repository });

    await app.inject('/products'); // MISS
    expect((await app.inject('/products')).headers['x-cache']).toBe('HIT');

    await postCheckout(app, [{ productId: id('CASE-IP15-BLK'), quantity: 2 }]);

    const after = await app.inject('/products');
    expect(after.headers['x-cache']).toBe('MISS');
    expect(counter.calls).toBe(2);
    const product = after.json().items.find((p: { sku: string }) => p.sku === 'CASE-IP15-BLK');
    expect(product.available).toBe(23);
    await app.close();
  });

  it('replay e checkout recusado não invalidam o cache', async () => {
    const { repository, counter } = countingRepository(createPgCatalogRepository(pool));
    const { app } = await buildTestApp(pool, { repository });
    const items = [{ productId: id('CASE-IP15-BLK'), quantity: 1 }];
    await postCheckout(app, items, 'cache-key');

    await app.inject('/products'); // MISS (invalidado pelo checkout)
    expect((await app.inject('/products')).headers['x-cache']).toBe('HIT');

    await postCheckout(app, items, 'cache-key'); // replay
    await postCheckout(app, [{ productId: id('CASE-A55-PNK'), quantity: 1 }]); // 409
    await postCheckout(app, [{ productId: 999_999, quantity: 1 }]); // 422

    expect((await app.inject('/products')).headers['x-cache']).toBe('HIT');
    expect(counter.calls).toBe(1);
    await app.close();
  });
});

describe('POST /checkout — concorrência', () => {
  it('50 checkouts simultâneos de um produto com estoque 5 → 5×202, 45×409 e estoque 0', async () => {
    const { app } = await buildTestApp(pool);
    const productId = id('CASE-S24U-GRN');
    expect(await stockOf('CASE-S24U-GRN')).toBe(5);

    const responses = await Promise.all(
      Array.from({ length: 50 }, () => postCheckout(app, [{ productId, quantity: 1 }])),
    );

    const statuses = responses.map((r) => r.statusCode);
    expect(statuses.filter((s) => s === 202)).toHaveLength(5);
    expect(statuses.filter((s) => s === 409)).toHaveLength(45);
    expect(await stockOf('CASE-S24U-GRN')).toBe(0);
    expect(await count('orders')).toBe(5);
    expect(await count('outbox')).toBe(5);
    await app.close();
  });

  it('10 requests simultâneos com a mesma chave → 1 pedido, o mesmo orderId em todos', async () => {
    const { app } = await buildTestApp(pool);
    const items = [{ productId: id('CASE-IP15-BLK'), quantity: 1 }];

    const responses = await Promise.all(
      Array.from({ length: 10 }, () => postCheckout(app, items, 'concurrent-key')),
    );

    expect(responses.every((r) => r.statusCode === 202)).toBe(true);
    const orderIds = new Set(responses.map((r) => r.json().orderId));
    expect(orderIds.size).toBe(1);
    expect(responses.filter((r) => r.headers['idempotent-replayed'] === 'true')).toHaveLength(9);
    expect(await count('orders')).toBe(1);
    expect(await count('outbox')).toBe(1);
    expect(await stockOf('CASE-IP15-BLK')).toBe(24);
    await app.close();
  });

  it('pedidos simultâneos com os mesmos produtos em ordens diferentes não geram deadlock', async () => {
    const { app } = await buildTestApp(pool);
    const a = id('CASE-IP15-CLR');
    const b = id('CASE-S24-CLR');

    const responses = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        postCheckout(
          app,
          i % 2 === 0
            ? [
                { productId: a, quantity: 1 },
                { productId: b, quantity: 1 },
              ]
            : [
                { productId: b, quantity: 1 },
                { productId: a, quantity: 1 },
              ],
        ),
      ),
    );

    expect(responses.every((r) => r.statusCode === 202)).toBe(true);
    expect(await stockOf('CASE-IP15-CLR')).toBe(40 - 20);
    expect(await stockOf('CASE-S24-CLR')).toBe(30 - 20);
    await app.close();
  });
});

describe('POST /checkout — OpenAPI', () => {
  it('documenta o header, o 202 e os erros com o ErrorResponse', async () => {
    const { app } = await buildTestApp(pool);
    const spec = (await app.inject('/docs/json')).json();
    const post = spec.paths['/checkout'].post;

    expect(post.tags).toEqual(['checkout']);
    expect(post.parameters).toContainEqual(
      expect.objectContaining({ in: 'header', name: 'idempotency-key', required: true }),
    );
    expect(post.responses['202'].headers.location).toBeDefined();
    for (const code of ['400', '409', '422', '500']) {
      expect(post.responses[code].content['application/json'].schema).toEqual({
        $ref: '#/components/schemas/ErrorResponse',
      });
    }
    await app.close();
  });
});
