import { buildApp } from './app.js';
import { loadConfig } from './shared/config.js';
import { createPool } from './shared/db.js';
import { loggerOptions } from './shared/logger.js';
import { createMetrics } from './shared/metrics.js';
import { initTracing } from './shared/tracing.js';
import { createPgCatalogRepository } from './modules/catalog/repository.js';
import { createPgCheckoutRepository } from './modules/checkout/repository.js';
import { createPgOrdersRepository } from './modules/orders/repository.js';
import { createFakeErp } from './modules/erp/fake.js';
import { createWorker } from './modules/worker/worker.js';
import { getOutboxStats } from './modules/worker/repository.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

const config = loadConfig();
// Antes de tudo: os spans criados a partir daqui usam este provider.
const tracing = initTracing({ consoleExporter: config.tracingConsoleExporter });
const pool = createPool(config.databaseUrl);

// Registry único: API (HTTP, cache, checkout), worker (worker, ERP) e gauges da outbox.
const metrics = createMetrics({
  outboxStats: () => getOutboxStats(pool),
  onOutboxStatsError: (err) =>
    app.log.warn(
      { err, event: 'metrics.outbox_stats_error' },
      'falha ao ler a outbox para as métricas; mantendo os últimos valores',
    ),
});

const { app } = await buildApp({
  catalogRepository: createPgCatalogRepository(pool),
  catalogCacheTtlMs: config.catalogCacheTtlMs,
  checkoutRepository: createPgCheckoutRepository(pool),
  ordersRepository: createPgOrdersRepository(pool),
  metrics,
  logger: loggerOptions(config.logLevel),
});

// Worker no mesmo processo da API (DESIGN.md, decisão 8). Só é iniciado depois do listen.
const worker = createWorker({
  pool,
  erp: createFakeErp({
    failureRate: config.erp.failureRate,
    minLatencyMs: config.erp.minLatencyMs,
    maxLatencyMs: config.erp.maxLatencyMs,
  }),
  logger: app.log.child({ component: 'worker' }),
  metrics,
  pollIntervalMs: config.worker.pollIntervalMs,
  batchSize: config.worker.batchSize,
  retryDelayMs: config.worker.retryDelayMs,
  erpTimeoutMs: config.erp.timeoutMs,
});

pool.on('error', (err) =>
  app.log.error({ err, event: 'db.pool_error' }, 'erro em conexão ociosa do pool'),
);

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  app.log.info({ event: 'server.shutdown', signal }, 'encerrando');

  const forceExit = setTimeout(() => {
    app.log.error({ event: 'server.shutdown_timeout' }, 'shutdown excedeu o tempo; forçando saída');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);
  forceExit.unref();

  try {
    await app.close(); // para de aceitar conexões e espera os requests em andamento
    await worker.stop(); // para de agendar e espera o evento em andamento
    await pool.end();
    await tracing.shutdown(); // envia os spans pendentes
    process.exit(0);
  } catch (err) {
    app.log.error({ err, event: 'server.shutdown_error' }, 'erro no shutdown');
    process.exit(1);
  }
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

try {
  await app.listen({ port: config.port, host: config.host });
  app.log.info(
    { event: 'server.started', docs: `http://localhost:${config.port}/docs` },
    'API no ar',
  );
  worker.start();
} catch (err) {
  app.log.error({ err, event: 'server.start_error' }, 'falha ao iniciar');
  await pool.end();
  process.exit(1);
}
