import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { createPgCatalogRepository } from '../../src/modules/catalog/repository.js';
import { buildTestApp, countingRepository, createTestPool } from '../helpers.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

let pool: pg.Pool;

beforeAll(() => {
  pool = createTestPool();
});
afterAll(async () => {
  await pool.end();
});

describe('GET /products', () => {
  it('retorna o catálogo do banco: MISS na primeira chamada e HIT na segunda, sem nova ida ao banco', async () => {
    const { repository, counter } = countingRepository(createPgCatalogRepository(pool));
    const { app } = await buildTestApp(pool, { repository });

    const first = await app.inject({ method: 'GET', url: '/products' });
    expect(first.statusCode).toBe(200);
    expect(first.headers['x-cache']).toBe('MISS');

    const body = first.json();
    expect(body.items).toHaveLength(8);
    expect(body.items).toContainEqual({
      productId: expect.any(Number),
      sku: 'CASE-IP15-BLK',
      name: 'Capa iPhone 15 Silicone Preta',
      priceCents: 7990,
      available: 25,
    });
    // produto sem estoque também aparece
    expect(body.items).toContainEqual(
      expect.objectContaining({ sku: 'CASE-A55-PNK', available: 0 }),
    );
    // productId é o id numérico (PK), único por produto
    const ids: unknown[] = body.items.map((p: { productId: unknown }) => p.productId);
    expect(ids.every((id) => Number.isInteger(id) && (id as number) > 0)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
    // ordenado por nome, sem diferenciar maiúsculas
    const names: string[] = body.items.map((p: { name: string }) => p.name);
    expect(names).toEqual(
      [...names].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())),
    );

    const second = await app.inject({ method: 'GET', url: '/products' });
    expect(second.statusCode).toBe(200);
    expect(second.headers['x-cache']).toBe('HIT');
    expect(second.json()).toEqual(body);
    expect(counter.calls).toBe(1);

    await app.close();
  });

  it('expira após o TTL e volta ao banco', async () => {
    const clock = { now: 0 };
    const { repository, counter } = countingRepository(createPgCatalogRepository(pool));
    const { app } = await buildTestApp(pool, { repository, ttlMs: 1_000, now: () => clock.now });

    expect((await app.inject('/products')).headers['x-cache']).toBe('MISS');
    clock.now = 999;
    expect((await app.inject('/products')).headers['x-cache']).toBe('HIT');
    clock.now = 1_000;
    expect((await app.inject('/products')).headers['x-cache']).toBe('MISS');
    expect(counter.calls).toBe(2);

    await app.close();
  });

  it('anti-stampede: 20 requests simultâneos com cache vazio → 1 ida ao banco', async () => {
    const { repository, counter } = countingRepository(createPgCatalogRepository(pool), 50);
    const { app } = await buildTestApp(pool, { repository });

    const responses = await Promise.all(
      Array.from({ length: 20 }, () => app.inject({ method: 'GET', url: '/products' })),
    );

    expect(counter.calls).toBe(1);
    expect(responses.every((r) => r.statusCode === 200)).toBe(true);
    const bodies = new Set(responses.map((r) => r.body));
    expect(bodies.size).toBe(1);

    await app.close();
  });

  it('banco fora do ar com cache vencido → 200 com o valor antigo e X-Cache: STALE', async () => {
    const clock = { now: 0 };
    const real = createPgCatalogRepository(pool);
    let dbDown = false;
    const { app } = await buildTestApp(pool, {
      now: () => clock.now,
      ttlMs: 1_000,
      repository: {
        listProducts: () =>
          dbDown ? Promise.reject(new Error('connection refused')) : real.listProducts(),
      },
    });

    const fresh = await app.inject('/products');
    clock.now = 5_000;
    dbDown = true;

    const stale = await app.inject('/products');
    expect(stale.statusCode).toBe(200);
    expect(stale.headers['x-cache']).toBe('STALE');
    expect(stale.json()).toEqual(fresh.json());

    await app.close();
  });

  it('banco fora do ar sem valor em cache → 500 no formato único de erro, sem detalhes internos', async () => {
    const { app } = await buildTestApp(pool, {
      repository: {
        listProducts: () => Promise.reject(new Error('connection refused: segredo-interno')),
      },
    });

    const res = await app.inject({
      method: 'GET',
      url: '/products',
      headers: { 'x-correlation-id': 'req-500' },
    });

    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({
      error: { code: 'INTERNAL_ERROR', message: 'Erro interno inesperado' },
      correlationId: 'req-500',
    });
    expect(res.body).not.toContain('segredo-interno');

    await app.close();
  });
});

describe('correlationId', () => {
  it('repassa o x-correlation-id recebido no header da resposta', async () => {
    const { app } = await buildTestApp(pool);
    const res = await app.inject({ url: '/products', headers: { 'x-correlation-id': 'abc-123' } });
    expect(res.headers['x-correlation-id']).toBe('abc-123');
    await app.close();
  });

  it('gera um UUID quando o header está ausente ou é inválido', async () => {
    const { app } = await buildTestApp(pool);
    const absent = await app.inject('/products');
    const invalid = await app.inject({
      url: '/products',
      headers: { 'x-correlation-id': 'tem espaço e\tcontrole' },
    });
    expect(absent.headers['x-correlation-id']).toMatch(UUID);
    expect(invalid.headers['x-correlation-id']).toMatch(UUID);
    await app.close();
  });
});

describe('erros e OpenAPI', () => {
  it('rota inexistente → 404 no formato único de erro', async () => {
    const { app } = await buildTestApp(pool);
    const res = await app.inject({
      url: '/nao-existe',
      headers: { 'x-correlation-id': 'req-404' },
    });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({
      error: { code: 'NOT_FOUND', message: 'Rota GET /nao-existe não encontrada' },
      correlationId: 'req-404',
    });
    await app.close();
  });

  it('expõe o OpenAPI em /docs/json com GET /products e o schema ErrorResponse reutilizável', async () => {
    const { app } = await buildTestApp(pool);
    const res = await app.inject('/docs/json');
    expect(res.statusCode).toBe(200);
    const spec = res.json();
    expect(spec.openapi).toMatch(/^3\./);
    expect(spec.components.schemas.ErrorResponse).toBeDefined();
    const get = spec.paths['/products'].get;
    expect(get.responses['200']).toBeDefined();
    expect(get.responses['500'].content['application/json'].schema).toEqual({
      $ref: '#/components/schemas/ErrorResponse',
    });
    expect((await app.inject('/docs')).statusCode).toBeLessThan(400);
    await app.close();
  });
});
