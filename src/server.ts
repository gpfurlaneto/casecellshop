import { buildApp } from './app.js';
import { loadConfig } from './shared/config.js';
import { createPool } from './shared/db.js';
import { createPgCatalogRepository } from './modules/catalog/repository.js';
import { createPgCheckoutRepository } from './modules/checkout/repository.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

const config = loadConfig();
const pool = createPool(config.databaseUrl);

const { app } = await buildApp({
  catalogRepository: createPgCatalogRepository(pool),
  catalogCacheTtlMs: config.catalogCacheTtlMs,
  checkoutRepository: createPgCheckoutRepository(pool),
  logger: { level: config.logLevel },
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
    await pool.end();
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
} catch (err) {
  app.log.error({ err, event: 'server.start_error' }, 'falha ao iniciar');
  await pool.end();
  process.exit(1);
}
