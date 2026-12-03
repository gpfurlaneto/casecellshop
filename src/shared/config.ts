export interface Config {
  port: number;
  host: string;
  logLevel: string;
  databaseUrl: string;
  catalogCacheTtlMs: number;
  /** Imprime os spans do OpenTelemetry no console. */
  tracingConsoleExporter: boolean;
  worker: {
    pollIntervalMs: number;
    batchSize: number;
    retryDelayMs: number;
  };
  erp: {
    timeoutMs: number;
    failureRate: number;
    minLatencyMs: number;
    maxLatencyMs: number;
  };
}

const DEFAULT_DATABASE_URL = 'postgres://casecellshop:casecellshop@localhost:5432/casecellshop';

function intFromEnv(name: string, fallback: number, min = 0): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min) {
    throw new Error(`Variável de ambiente ${name} inválida: "${raw}" (esperado inteiro >= ${min})`);
  }
  return value;
}

function boolFromEnv(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  throw new Error(`Variável de ambiente ${name} inválida: "${raw}" (esperado true ou false)`);
}

/** Número entre 0 e 1 (ex.: taxa de falha). */
function rateFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new Error(
      `Variável de ambiente ${name} inválida: "${raw}" (esperado número entre 0 e 1)`,
    );
  }
  return value;
}

export function loadConfig(): Config {
  const erp = {
    timeoutMs: intFromEnv('ERP_TIMEOUT_MS', 2_000, 1),
    failureRate: rateFromEnv('ERP_FAILURE_RATE', 0.2),
    minLatencyMs: intFromEnv('ERP_MIN_LATENCY_MS', 100),
    maxLatencyMs: intFromEnv('ERP_MAX_LATENCY_MS', 1_500),
  };
  if (erp.minLatencyMs > erp.maxLatencyMs) {
    throw new Error(
      `ERP_MIN_LATENCY_MS (${erp.minLatencyMs}) não pode ser maior que ERP_MAX_LATENCY_MS (${erp.maxLatencyMs})`,
    );
  }

  return {
    port: intFromEnv('PORT', 3000),
    host: process.env.HOST || '0.0.0.0',
    logLevel: process.env.LOG_LEVEL || 'info',
    databaseUrl: process.env.DATABASE_URL || DEFAULT_DATABASE_URL,
    catalogCacheTtlMs: intFromEnv('CATALOG_CACHE_TTL_MS', 30_000),
    tracingConsoleExporter: boolFromEnv('TRACING_CONSOLE_EXPORTER', true),
    worker: {
      pollIntervalMs: intFromEnv('WORKER_POLL_INTERVAL_MS', 1_000, 1),
      batchSize: intFromEnv('WORKER_BATCH_SIZE', 10, 1),
      retryDelayMs: intFromEnv('WORKER_RETRY_DELAY_MS', 5_000),
    },
    erp,
  };
}
