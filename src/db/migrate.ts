import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { Pool } from 'pg';

// Funciona tanto a partir de src/db (tsx) quanto de dist/db (build).
const DB_DIR = fileURLToPath(new URL('../../db/', import.meta.url));

/** Aplica, em ordem, os arquivos de db/migrations ainda não registrados em schema_migrations. */
export async function runMigrations(pool: Pool): Promise<string[]> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name        TEXT PRIMARY KEY,
      applied_at  TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);

  const files = (await readdir(`${DB_DIR}migrations`)).filter((f) => f.endsWith('.sql')).sort();
  const applied: string[] = [];

  for (const file of files) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Lock para duas execuções simultâneas não aplicarem a mesma migração.
      await client.query('LOCK TABLE schema_migrations IN EXCLUSIVE MODE');
      const { rowCount } = await client.query('SELECT 1 FROM schema_migrations WHERE name = $1', [
        file,
      ]);
      if (rowCount === 0) {
        await client.query(await readFile(`${DB_DIR}migrations/${file}`, 'utf8'));
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
        applied.push(file);
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }
  return applied;
}

export async function runSeed(pool: Pool): Promise<void> {
  await pool.query(await readFile(`${DB_DIR}seed.sql`, 'utf8'));
}
