import { Type, type Static } from '@sinclair/typebox';
import type { FastifyInstance } from 'fastify';
import { AppError, ErrorResponseRef } from '../../shared/errors.js';
import { PG_INT_MAX } from '../../shared/db.js';
import { ORDER_STATUSES } from '../checkout/repository.js';
import type { OrdersRepository } from './repository.js';

const OrderParams = Type.Object({
  orderId: Type.Integer({ minimum: 1, maximum: PG_INT_MAX, examples: [42] }),
});
type OrderParams = Static<typeof OrderParams>;

const OrderStatusResponse = Type.Object({
  orderId: Type.Integer({ minimum: 1, examples: [42] }),
  status: Type.Union(
    ORDER_STATUSES.map((s) => Type.Literal(s)),
    { description: 'PAGO: aguardando o ERP. FATURADO: nota emitida.' },
  ),
  attempts: Type.Integer({
    minimum: 0,
    examples: [1],
    description: 'Chamadas feitas ao ERP para este pedido (inclui a que deu certo)',
  }),
  invoiceId: Type.Union([Type.String({ examples: ['NF-42'] }), Type.Null()], {
    description: 'Nota emitida pelo ERP; null enquanto o pedido não for faturado',
  }),
  createdAt: Type.String({ format: 'date-time' }),
  updatedAt: Type.String({ format: 'date-time' }),
});

export async function ordersRoutes(app: FastifyInstance, opts: { orders: OrdersRepository }) {
  app.get<{ Params: OrderParams }>(
    '/orders/:orderId/status',
    {
      schema: {
        tags: ['orders'],
        summary: 'Status do pedido',
        description:
          'Acompanha o envio do pedido ao ERP, feito em segundo plano. O pedido nasce PAGO e vai ' +
          'para FATURADO quando o ERP emite a nota. Se o ERP falhar, o envio é repetido; depois de ' +
          '3 falhas o pedido continua PAGO, aguardando reprocessamento manual.',
        params: OrderParams,
        response: {
          200: OrderStatusResponse,
          400: ErrorResponseRef,
          404: ErrorResponseRef,
          500: ErrorResponseRef,
        },
      },
    },
    async (request) => {
      const order = await opts.orders.getStatus(request.params.orderId);
      if (!order) {
        throw new AppError(404, 'ORDER_NOT_FOUND', 'Pedido não encontrado', {
          orderId: request.params.orderId,
        });
      }
      return order;
    },
  );
}
