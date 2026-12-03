import type { FastifyBaseLogger } from 'fastify';
import { AppError } from '../../shared/errors.js';
import { canonicalItems, hashCheckoutRequest, type CheckoutItem } from './hash.js';
import type { CheckoutRepository, OrderStatus } from './repository.js';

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
      const result = await deps.repository.createOrder({
        idempotencyKey: input.idempotencyKey,
        requestHash,
        items,
        correlationId: input.correlationId,
      });

      switch (result.kind) {
        case 'created':
          deps.onOrderCreated();
          log.info(
            { event: 'checkout.accepted', orderId: result.orderId, itemCount: items.length },
            'pedido criado',
          );
          return { orderId: result.orderId, status: result.status, replayed: false };

        case 'existing':
          if (result.requestHash !== requestHash) {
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
          log.info(
            { event: 'checkout.replayed', orderId: result.orderId },
            'pedido existente devolvido',
          );
          return { orderId: result.orderId, status: result.status, replayed: true };

        case 'product_not_found':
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
          log.info(
            { event: 'checkout.rejected', reason: 'out_of_stock', productId: result.productId },
            'estoque insuficiente',
          );
          throw new AppError(409, 'OUT_OF_STOCK', 'Estoque insuficiente para o produto', {
            productId: result.productId,
          });
      }
    },
  };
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
