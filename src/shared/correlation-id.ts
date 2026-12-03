import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { FastifyInstance } from 'fastify';

export const CORRELATION_ID_HEADER = 'x-correlation-id';

// Aceita só valores curtos e sem caracteres especiais, para não injetar lixo nos logs.
const VALID_CORRELATION_ID = /^[A-Za-z0-9._:-]{1,128}$/;

/** Usado como genReqId do Fastify: o correlationId vira o request.id. */
export function resolveCorrelationId(req: IncomingMessage): string {
  const header = req.headers[CORRELATION_ID_HEADER];
  const value = Array.isArray(header) ? header[0] : header;
  return value && VALID_CORRELATION_ID.test(value) ? value : randomUUID();
}

export function registerCorrelationId(app: FastifyInstance): void {
  app.addHook('onRequest', async (request, reply) => {
    reply.header(CORRELATION_ID_HEADER, request.id);
  });
}
