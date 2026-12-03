export interface Config {
  port: number;
  host: string;
  logLevel: string;
  databaseUrl: string;
  catalogCacheTtlMs: number;
}

const DEFAULT_DATABASE_URL = 'postgres://casecellshop:casecellshop@localhost:5432/casecellshop';

function intFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`Variável de ambiente ${name} inválida: "${raw}" (esperado inteiro >= 0)`);
  }
  return value;
}

export function loadConfig(): Config {
  return {
    port: intFromEnv('PORT', 3000),
    host: process.env.HOST || '0.0.0.0',
    logLevel: process.env.LOG_LEVEL || 'info',
    databaseUrl: process.env.DATABASE_URL || DEFAULT_DATABASE_URL,
    catalogCacheTtlMs: intFromEnv('CATALOG_CACHE_TTL_MS', 30_000),
  };
}
