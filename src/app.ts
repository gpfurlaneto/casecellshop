import Fastify, { LogController, type FastifyInstance, type FastifyServerOptions } from 'fastify';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { registerErrorHandling } from './shared/errors.js';
import { registerCorrelationId, resolveCorrelationId } from './shared/correlation-id.js';
import type { CatalogRepository } from './modules/catalog/repository.js';
import { createCatalogService, type CatalogService } from './modules/catalog/service.js';
import { catalogRoutes } from './modules/catalog/routes.js';
import type { CheckoutRepository } from './modules/checkout/repository.js';
import { createCheckoutService, type CheckoutService } from './modules/checkout/service.js';
import { checkoutRoutes } from './modules/checkout/routes.js';
import type { OrdersRepository } from './modules/orders/repository.js';
import { ordersRoutes } from './modules/orders/routes.js';

export interface AppDeps {
  catalogRepository: CatalogRepository;
  catalogCacheTtlMs: number;
  checkoutRepository: CheckoutRepository;
  ordersRepository: OrdersRepository;
  logger?: FastifyServerOptions['logger'];
  /** Relógio injetável (testes). */
  now?: () => number;
}

export interface App {
  app: FastifyInstance;
  catalog: CatalogService;
  checkout: CheckoutService;
}

export async function buildApp(deps: AppDeps): Promise<App> {
  const app = Fastify({
    logger: deps.logger ?? false,
    genReqId: resolveCorrelationId,
    // O correlationId é o request.id e aparece nos logs com esse nome.
    logController: new LogController({ requestIdLogLabel: 'correlationId' }),
  });

  registerCorrelationId(app);
  registerErrorHandling(app);

  await app.register(swagger, {
    openapi: {
      info: {
        title: 'CaseCellShop API',
        description: 'Catálogo de capas de celular, checkout assíncrono e status de pedidos.',
        version: '1.0.0',
      },
      tags: [
        { name: 'catalog', description: 'Catálogo de produtos' },
        { name: 'checkout', description: 'Criação de pedidos' },
        { name: 'orders', description: 'Acompanhamento de pedidos' },
      ],
    },
    // Usa o $id dos schemas (ex.: ErrorResponse) como nome do componente no OpenAPI.
    refResolver: {
      buildLocalReference: (json, _baseUri, _fragment, i) => String(json.$id ?? `def-${i}`),
    },
  });
  await app.register(swaggerUi, { routePrefix: '/docs' });

  const catalog = createCatalogService({
    repository: deps.catalogRepository,
    cacheTtlMs: deps.catalogCacheTtlMs,
    logger: app.log,
    now: deps.now,
  });
  await app.register(catalogRoutes, { catalog });

  const checkout = createCheckoutService({
    repository: deps.checkoutRepository,
    // Após o COMMIT de um pedido novo: o estoque mudou, o catálogo em cache ficou velho.
    onOrderCreated: () => catalog.invalidate(),
  });
  await app.register(checkoutRoutes, { checkout });
  await app.register(ordersRoutes, { orders: deps.ordersRepository });

  return { app, catalog, checkout };
}
