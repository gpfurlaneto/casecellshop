import { loadConfig } from '../src/shared/config.js';
import { createPool } from '../src/shared/db.js';
import { runMigrations } from '../src/db/migrate.js';

const pool = createPool(loadConfig().databaseUrl);
try {
  const applied = await runMigrations(pool);
  console.log(
    applied.length ? `Migrações aplicadas: ${applied.join(', ')}` : 'Nenhuma migração pendente.',
  );
} finally {
  await pool.end();
}
