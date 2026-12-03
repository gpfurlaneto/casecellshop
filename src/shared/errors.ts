import { Type, type Static } from '@sinclair/typebox';
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

/** Formato único de erro da API: { error: { code, message, details }, correlationId }. */
export const ErrorResponse = Type.Object(
  {
    error: Type.Object({
      code: Type.String({ examples: ['VALIDATION_ERROR'] }),
      message: Type.String(),
      details: Type.Optional(Type.Unknown()),
    }),
    correlationId: Type.String(),
  },
  { $id: 'ErrorResponse', description: 'Formato único de erro' },
);
export type ErrorResponse = Static<typeof ErrorResponse>;

/** Referência ao schema registrado, para usar nas respostas das rotas. */
export const ErrorResponseRef = Type.Unsafe<ErrorResponse>(Type.Ref('ErrorResponse'));

/** Erro de negócio/aplicação com status HTTP e código estável para o cliente. */
export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

function sendError(
  reply: FastifyReply,
  request: FastifyRequest,
  statusCode: number,
  code: string,
  message: string,
  details?: unknown,
) {
  const body: ErrorResponse = {
    error: { code, message, ...(details === undefined ? {} : { details }) },
    correlationId: request.id,
  };
  return reply.status(statusCode).send(body);
}

export function registerErrorHandling(app: FastifyInstance): void {
  app.addSchema(ErrorResponse);

  app.setErrorHandler((err: FastifyError | AppError, request, reply) => {
    if (err instanceof AppError) {
      if (err.statusCode >= 500) request.log.error({ err, event: 'http.error' }, 'request failed');
      return sendError(reply, request, err.statusCode, err.code, err.message, err.details);
    }

    if (err.validation) {
      return sendError(reply, request, 400, 'VALIDATION_ERROR', err.message, err.validation);
    }

    // Erros 4xx do próprio Fastify (JSON malformado, content-type inválido, body grande demais...).
    if (err.statusCode && err.statusCode >= 400 && err.statusCode < 500) {
      return sendError(reply, request, err.statusCode, 'BAD_REQUEST', err.message);
    }

    request.log.error({ err, event: 'http.error' }, 'unhandled error');
    return sendError(reply, request, 500, 'INTERNAL_ERROR', 'Erro interno inesperado');
  });

  app.setNotFoundHandler((request, reply) =>
    sendError(
      reply,
      request,
      404,
      'NOT_FOUND',
      `Rota ${request.method} ${request.url} não encontrada`,
    ),
  );
}
