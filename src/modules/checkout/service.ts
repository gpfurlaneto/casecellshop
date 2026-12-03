import type { Span } from '@opentelemetry/api';
import type { FastifyBaseLogger } from 'fastify';
import { AppError } from '../../shared/errors.js';
import type { CheckoutResultLabel, Metrics } from '../../shared/metrics.js';
import { recordSpanException, traceparentOf, tracer } from '../../shared/tracing.js';
import { canonicalItems, hashCheckoutRequest, type CheckoutItem } from './hash.js';
import type { CheckoutRepository, CreateOrderResult, OrderStatus } from './repository.js';

export interface CheckoutInput {
  idempotencyKey: string;
  items: CheckoutItem[];
  correlationId: string;
}

export interface CheckoutResult {
  orderId: number;
  status: OrderStatus;
  /** true quando a chave já tinha um pedido com o mesmo body (retry ou duplo clique). */
  replayed: boolean;
}

export interface CheckoutService {
  checkout(input: CheckoutInput, log: FastifyBaseLogger): Promise<CheckoutResult>;
}

export interface CheckoutServiceDeps {
  repository: CheckoutRepository;
  /** Chamado após o COMMIT de um pedido novo (invalida o cache do catálogo). */
  onOrderCreated: () => void;
  /** checkout_total: os resultados de negócio são contados aqui; 400 e 500, na rota. */
  metrics: Metrics;
}

export function createCheckoutService(deps: CheckoutServiceDeps): CheckoutService {
  return {
    async checkout(input, log) {
      const duplicated = findDuplicatedProductIds(input.items);
      if (duplicated.length > 0) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          'Cada productId pode aparecer só uma vez em items; some as quantidades num único item',
          { productIds: duplicated },
        );
      }

      const items = canonicalItems(input.items);
      const requestHash = hashCheckoutRequest(items);

      // Span checkout.create: a transação inteira. O traceparent dele vai para a outbox, e o
      // worker cria o span worker.process como filho, ligando o request ao envio ao ERP.
      return tracer.startActiveSpan('checkout.create', async (span) => {
        try {
          const result = await deps.repository.createOrder({
            idempotencyKey: input.idempotencyKey,
            requestHash,
            items,
            correlationId: input.correlationId,
            traceparent: traceparentOf(),
          });
          return handleResult(result, requestHash, items.length, span, log);
        } catch (err) {
          if (!(err instanceof AppError)) recordSpanException(span, err);
          throw err;
        } finally {
          span.end();
        }
      });
    },
  };

  /** Registra o resultado (span, métrica e log) e o converte em resposta ou AppError. */
  function handleResult(
    result: CreateOrderResult,
    requestHash: string,
    itemCount: number,
    span: Span,
    log: FastifyBaseLogger,
  ): CheckoutResult {
    const record = (label: CheckoutResultLabel, orderId?: number) => {
      span.setAttribute('checkout.result', label);
      if (orderId !== undefined) span.setAttribute('order.id', orderId);
      deps.metrics.checkout.inc({ result: label });
    };

    switch (result.kind) {
      case 'created':
        record('accepted', result.orderId);
        deps.onOrderCreated();
        log.info(
          { event: 'checkout.accepted', orderId: result.orderId, itemCount },
          'pedido criado',
        );
        return { orderId: result.orderId, status: result.status, replayed: false };

      case 'existing':
        if (result.requestHash !== requestHash) {
          record('idempotency_key_reused', result.orderId);
          log.warn(
            {
              event: 'checkout.rejected',
              reason: 'idempotency_key_reused',
              orderId: result.orderId,
            },
            'Idempotency-Key reutilizada com outro body',
          );
          throw new AppError(
            422,
            'IDEMPOTENCY_KEY_REUSED',
            'Esta Idempotency-Key já foi usada com um body diferente',
          );
        }
        record('replayed', result.orderId);
        log.info(
          { event: 'checkout.replayed', orderId: result.orderId },
          'pedido existente devolvido',
        );
        return { orderId: result.orderId, status: result.status, replayed: true };

      case 'product_not_found':
        record('product_not_found');
        log.info(
          {
            event: 'checkout.rejected',
            reason: 'product_not_found',
            productIds: result.productIds,
          },
          'produto inexistente',
        );
        throw new AppError(422, 'PRODUCT_NOT_FOUND', 'Produto não encontrado', {
          productIds: result.productIds,
        });

      case 'out_of_stock':
        record('out_of_stock');
        span.setAttribute('product.id', result.productId);
        log.info(
          { event: 'checkout.rejected', reason: 'out_of_stock', productId: result.productId },
          'estoque insuficiente',
        );
        throw new AppError(409, 'OUT_OF_STOCK', 'Estoque insuficiente para o produto', {
          productId: result.productId,
        });
    }
  }
}

function findDuplicatedProductIds(items: readonly CheckoutItem[]): number[] {
  const seen = new Set<number>();
  const duplicated = new Set<number>();
  for (const { productId } of items) {
    if (seen.has(productId)) duplicated.add(productId);
    seen.add(productId);
  }
  return [...duplicated].sort((a, b) => a - b);
}
