import Fastify, { type FastifyBaseLogger } from 'fastify';
import type pg from 'pg';
import { buildApp, type App } from '../src/app.js';
import { runSeed } from '../src/db/migrate.js';
import { createPool } from '../src/shared/db.js';
import { createPgCheckoutRepository } from '../src/modules/checkout/repository.js';
import { createPgOrdersRepository } from '../src/modules/orders/repository.js';
import { ErpError, type ErpClient, type InvoiceRequest } from '../src/modules/erp/client.js';
import { createWorker, type WorkerDeps } from '../src/modules/worker/worker.js';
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
    ordersRepository: createPgOrdersRepository(pool),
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

/** Logger real (pino) que guarda cada linha de log em memória, para os testes conferirem. */
export function capturingLogger(): {
  logger: FastifyBaseLogger;
  logs: Array<Record<string, unknown>>;
} {
  const logs: Array<Record<string, unknown>> = [];
  const { log } = Fastify({
    logger: { level: 'debug', stream: { write: (line: string) => logs.push(JSON.parse(line)) } },
  });
  return { logger: log, logs };
}

/**
 * Comportamento de uma chamada ao ERP fake de teste:
 * ok → nota NF-<chave>; fail → ERP_UNAVAILABLE; hang → nunca responde (só o timeout encerra).
 */
export type ErpStep = 'ok' | 'fail' | 'hang';

/** ERP controlado pelo teste: segue os passos em ordem (o último se repete) e registra as chamadas. */
export function scriptedErp(steps: ErpStep[] = ['ok'], delayMs = 0) {
  const calls: InvoiceRequest[] = [];
  const erp: ErpClient = {
    async invoice(request) {
      const step = steps[Math.min(calls.length, steps.length - 1)];
      calls.push(request);
      if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
      if (step === 'fail') throw new ErpError('ERP_UNAVAILABLE', 'ERP indisponível (teste)');
      if (step === 'hang') return new Promise(() => {});
      return { invoiceId: `NF-${request.idempotencyKey}` };
    },
  };
  return { erp, calls };
}

/**
 * Worker de teste, chamado por runOnce(). O retry fica agendado para daqui a 1 min; o teste
 * antecipa a próxima tentativa com expireRetries(). Timeout do ERP curto (200 ms).
 */
export function createTestWorker(
  pool: pg.Pool,
  erp: ErpClient,
  overrides: Partial<WorkerDeps> = {},
) {
  const { logger, logs } = capturingLogger();
  const worker = createWorker({
    pool,
    erp,
    logger,
    pollIntervalMs: 10,
    batchSize: 10,
    retryDelayMs: 60_000,
    erpTimeoutMs: 200,
    ...overrides,
  });
  return { worker, logs };
}

/** Antecipa as tentativas agendadas: os eventos PENDENTE ficam vencidos agora. */
export async function expireRetries(pool: pg.Pool): Promise<void> {
  await pool.query(
    `UPDATE outbox SET next_attempt_at = now() - interval '1 second' WHERE status = 'PENDENTE'`,
  );
}

/** Cria um pedido pelo POST /checkout (o caminho real, que grava a outbox). Devolve o orderId. */
export async function createOrderViaCheckout(
  app: App['app'],
  productId: number,
  options: { quantity?: number; correlationId?: string } = {},
): Promise<number> {
  const res = await app.inject({
    method: 'POST',
    url: '/checkout',
    headers: {
      'idempotency-key': `key-${Math.random().toString(36).slice(2)}`,
      ...(options.correlationId ? { 'x-correlation-id': options.correlationId } : {}),
    },
    payload: { items: [{ productId, quantity: options.quantity ?? 1 }] },
  });
  if (res.statusCode !== 202) throw new Error(`checkout falhou: ${res.statusCode} ${res.body}`);
  return res.json().orderId;
}

/** Id de um produto do seed pelo sku. */
export async function productIdBySku(pool: pg.Pool, sku: string): Promise<number> {
  const { rows } = await pool.query<{ id: number }>('SELECT id FROM products WHERE sku = $1', [
    sku,
  ]);
  if (!rows[0]) throw new Error(`sku desconhecido no seed: ${sku}`);
  return rows[0].id;
}
