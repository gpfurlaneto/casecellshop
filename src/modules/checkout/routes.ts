import { Type, type Static } from '@sinclair/typebox';
import type { FastifyInstance } from 'fastify';
import { AppError, ErrorResponseRef } from '../../shared/errors.js';
import { ORDER_STATUSES } from './repository.js';
import type { CheckoutService } from './service.js';
import { PG_INT_MAX } from '../../shared/db.js';
import type { Metrics } from '../../shared/metrics.js';

export const IDEMPOTENCY_KEY_HEADER = 'idempotency-key';
export const IDEMPOTENT_REPLAYED_HEADER = 'idempotent-replayed';

const CheckoutHeaders = Type.Object({
  [IDEMPOTENCY_KEY_HEADER]: Type.String({
    pattern: '^[A-Za-z0-9._:-]{1,128}$',
    description:
      'Chave única da compra (1 a 128 caracteres em [A-Za-z0-9._:-], ex.: um UUID). ' +
      'Repetir a chave com o mesmo body devolve o mesmo pedido.',
    examples: ['7b0c1a52-3f1e-4c55-9d0e-2a6f1f3c9b10'],
  }),
});

const CheckoutBody = Type.Object({
  items: Type.Array(
    Type.Object({
      productId: Type.Integer({ minimum: 1, maximum: PG_INT_MAX, examples: [1] }),
      quantity: Type.Integer({ minimum: 1, maximum: PG_INT_MAX, examples: [2] }),
    }),
    { minItems: 1, description: 'Cada productId pode aparecer só uma vez' },
  ),
});
type CheckoutBody = Static<typeof CheckoutBody>;

const CheckoutAccepted = Type.Object({
  orderId: Type.Integer({ minimum: 1, examples: [42] }),
  status: Type.Union(
    ORDER_STATUSES.map((s) => Type.Literal(s)),
    { description: 'Status atual do pedido (num replay pode já estar FATURADO)' },
  ),
});

export async function checkoutRoutes(
  app: FastifyInstance,
  opts: { checkout: CheckoutService; metrics: Metrics },
) {
  app.post<{ Body: CheckoutBody; Headers: Static<typeof CheckoutHeaders> }>(
    '/checkout',
    {
      schema: {
        tags: ['checkout'],
        summary: 'Cria um pedido (checkout assíncrono)',
        description:
          'Dá baixa no estoque e grava o pedido como PAGO (pagamento fora do escopo) e o evento na ' +
          'outbox, tudo na mesma transação. O envio ao ERP acontece em segundo plano: acompanhe pelo ' +
          'Location. A Idempotency-Key é obrigatória: repetir a chave com o mesmo body devolve o ' +
          'mesmo pedido (Idempotent-Replayed: true); com outro body, 422. Só checkouts aceitos ' +
          'ficam associados à chave: um 409/422 pode ser repetido com a mesma chave.',
        headers: CheckoutHeaders,
        body: CheckoutBody,
        response: {
          202: {
            ...CheckoutAccepted,
            headers: {
              location: {
                type: 'string',
                description: 'URL do status do pedido',
                example: '/orders/42/status',
              },
              'idempotent-replayed': {
                type: 'string',
                enum: ['true'],
                description: 'Presente quando o pedido já existia para esta Idempotency-Key',
              },
            },
          },
          400: ErrorResponseRef,
          409: ErrorResponseRef,
          422: ErrorResponseRef,
          500: ErrorResponseRef,
        },
      },
      // Roda antes da validação do schema: a chave ausente tem um código próprio.
      preValidation: async (request) => {
        if (!request.headers[IDEMPOTENCY_KEY_HEADER]) {
          throw new AppError(
            400,
            'IDEMPOTENCY_KEY_REQUIRED',
            'O header Idempotency-Key é obrigatório',
          );
        }
      },
      // checkout_total para o que não chega ao service: 400 (schema, chave ausente, productId
      // repetido) e 5xx. Os resultados de negócio são contados no service.
      onResponse: async (_request, reply) => {
        if (reply.statusCode === 400) opts.metrics.checkout.inc({ result: 'invalid' });
        else if (reply.statusCode >= 500) opts.metrics.checkout.inc({ result: 'error' });
      },
    },
    async (request, reply) => {
      const result = await opts.checkout.checkout(
        {
          idempotencyKey: request.headers[IDEMPOTENCY_KEY_HEADER],
          items: request.body.items,
          correlationId: request.id,
        },
        request.log,
      );
      reply.header('location', `/orders/${result.orderId}/status`);
      if (result.replayed) reply.header(IDEMPOTENT_REPLAYED_HEADER, 'true');
      return reply.status(202).send({ orderId: result.orderId, status: result.status });
    },
  );
}
