import { Type } from '@sinclair/typebox';
import type { FastifyInstance } from 'fastify';
import { ErrorResponseRef } from '../../shared/errors.js';
import type { CatalogService } from './service.js';

const ProductSchema = Type.Object({
  productId: Type.Integer({ minimum: 1, examples: [1] }),
  sku: Type.String({ examples: ['CASE-IP15-BLK'] }),
  name: Type.String({ examples: ['Capa iPhone 15 Silicone Preta'] }),
  priceCents: Type.Integer({ minimum: 0, examples: [7990] }),
  available: Type.Integer({ minimum: 0, examples: [25] }),
});

const ProductListSchema = Type.Object({ items: Type.Array(ProductSchema) });

export async function catalogRoutes(app: FastifyInstance, opts: { catalog: CatalogService }) {
  app.get(
    '/products',
    {
      schema: {
        tags: ['catalog'],
        summary: 'Lista o catálogo de capas',
        description:
          'Servido de um cache em memória (TTL padrão de 30 s). O header X-Cache indica HIT, MISS ou ' +
          'STALE (banco indisponível e valor vencido servido). O estoque exibido pode estar ' +
          'desatualizado pelo tempo do TTL: o checkout é a fonte da verdade.',
        response: {
          200: {
            ...ProductListSchema,
            headers: {
              'x-cache': {
                type: 'string',
                enum: ['HIT', 'MISS', 'STALE'],
                description: 'Resultado do cache para esta resposta',
              },
            },
          },
          500: ErrorResponseRef,
        },
      },
    },
    async (_request, reply) => {
      const { value, status } = await opts.catalog.listProducts();
      reply.header('x-cache', status);
      return { items: value };
    },
  );
}
