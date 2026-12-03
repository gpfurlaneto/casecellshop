import type { FastifyBaseLogger } from 'fastify';
import type { Metrics } from '../../shared/metrics.js';
import { recordSpanException, tracer } from '../../shared/tracing.js';
import { SingleFlightCache, type CacheResult } from './cache.js';
import type { CatalogRepository, Product } from './repository.js';

export interface CatalogService {
  listProducts(): Promise<CacheResult<Product[]>>;
  /** Chamado após o COMMIT de um checkout aceito. */
  invalidate(): void;
}

export interface CatalogServiceDeps {
  repository: CatalogRepository;
  cacheTtlMs: number;
  logger: FastifyBaseLogger;
  metrics: Metrics;
  now?: () => number;
}

/**
 * Spans: catalog.list → catalog.cache (cache.result) → catalog.db (só quando vai ao banco).
 * Com o single-flight, o catalog.db aparece só no trace do request que disparou a carga.
 */
export function createCatalogService(deps: CatalogServiceDeps): CatalogService {
  const cache = new SingleFlightCache<Product[]>({
    ttlMs: deps.cacheTtlMs,
    now: deps.now,
    load: () =>
      tracer.startActiveSpan('catalog.db', async (span) => {
        try {
          const products = await deps.repository.listProducts();
          span.setAttribute('catalog.products', products.length);
          return products;
        } catch (err) {
          recordSpanException(span, err);
          throw err;
        } finally {
          span.end();
        }
      }),
    onStaleFallback: (err) =>
      deps.logger.warn(
        { err, event: 'catalog.cache.stale_fallback' },
        'falha ao carregar o catálogo; servindo valor vencido do cache',
      ),
  });

  return {
    listProducts: () =>
      tracer.startActiveSpan('catalog.list', async (listSpan) => {
        try {
          const result = await tracer.startActiveSpan('catalog.cache', async (cacheSpan) => {
            try {
              const result = await cache.get();
              cacheSpan.setAttribute('cache.result', result.status);
              return result;
            } catch (err) {
              recordSpanException(cacheSpan, err);
              throw err;
            } finally {
              cacheSpan.end();
            }
          });
          deps.metrics.productsCache.inc({ result: result.status.toLowerCase() });
          listSpan.setAttribute('cache.result', result.status);
          return result;
        } catch (err) {
          recordSpanException(listSpan, err);
          throw err;
        } finally {
          listSpan.end();
        }
      }),
    invalidate: () => cache.invalidate(),
  };
}
