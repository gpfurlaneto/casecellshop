import pg from 'pg';
import { runMigrations, runSeed } from '../src/db/migrate.js';

/** Recria o banco de teste (TEST_DATABASE_URL, definido no vitest.config.ts), aplica migrações e seed. */
export default async function setup() {
  const testUrl = new URL(process.env.TEST_DATABASE_URL!);
  const dbName = testUrl.pathname.slice(1);
  if (!/^[a-z0-9_]+_test$/.test(dbName)) {
    throw new Error(
      `Por segurança, o banco de teste precisa terminar em "_test" (recebido: "${dbName}")`,
    );
  }

  const adminUrl = new URL(testUrl);
  adminUrl.pathname = '/postgres';
  const admin = new pg.Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${dbName}`);
  } finally {
    await admin.end();
  }

  const pool = new pg.Pool({ connectionString: testUrl.toString() });
  try {
    await runMigrations(pool);
    await runSeed(pool);
  } finally {
    await pool.end();
  }
}
