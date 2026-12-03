import { loadConfig } from '../src/shared/config.js';
import { createPool } from '../src/shared/db.js';
import { runSeed } from '../src/db/migrate.js';

const pool = createPool(loadConfig().databaseUrl);
try {
  await runSeed(pool);
  console.log('Seed aplicado.');
} finally {
  await pool.end();
}
