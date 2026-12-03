import type { FastifyServerOptions } from 'fastify';

type PinoOptions = Exclude<FastifyServerOptions['logger'], boolean | undefined>;

/**
 * Formato dos logs (JSON, pino): `timestamp` em ISO 8601 e `level` como texto (info, warn...).
 * Usado pela API (server.ts) e pelos testes que conferem o formato.
 */
export function loggerOptions(level: string): PinoOptions {
  return {
    level,
    timestamp: () => `,"timestamp":"${new Date().toISOString()}"`,
    formatters: { level: (label: string) => ({ level: label }) },
  };
}
