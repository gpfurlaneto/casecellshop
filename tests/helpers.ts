import type pg from 'pg';
import { buildApp, type App } from '../src/app.js';
import { runSeed } from '../src/db/migrate.js';
import { createPool } from '../src/shared/db.js';
import { createPgCheckoutRepository } from '../src/modules/checkout/repository.js';
import {
  createPgCatalogRepository,
  type CatalogRepository,
} from '../src/modules/catalog/repository.js';

export function createTestPool(): pg.Pool {
  return createPool(process.env.DATABASE_URL!);
}

/** Envolve o repository real contando as idas ao banco e, opcionalmente, atrasando cada uma. */
export function countingRepository(inner: CatalogRepository, delayMs = 0) {
  const counter = { calls: 0 };
  const repository: CatalogRepository = {
    async listProducts() {
      counter.calls++;
      if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
      return inner.listProducts();
    },
  };
  return { repository, counter };
}

export async function buildTestApp(
  pool: pg.Pool,
  overrides: Partial<{ repository: CatalogRepository; ttlMs: number; now: () => number }> = {},
): Promise<App> {
  const built = await buildApp({
    catalogRepository: overrides.repository ?? createPgCatalogRepository(pool),
    catalogCacheTtlMs: overrides.ttlMs ?? 30_000,
    checkoutRepository: createPgCheckoutRepository(pool),
    now: overrides.now,
  });
  await built.app.ready();
  return built;
}

/** Apaga pedidos, itens e outbox e reaplica o seed (estoque volta aos valores originais). */
export async function resetDb(pool: pg.Pool): Promise<void> {
  await pool.query('TRUNCATE outbox, order_items, orders RESTART IDENTITY');
  await runSeed(pool);
}
