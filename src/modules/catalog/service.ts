import type { FastifyBaseLogger } from 'fastify';
import { SingleFlightCache, type CacheResult } from './cache.js';
import type { CatalogRepository, Product } from './repository.js';

export interface CatalogService {
  listProducts(): Promise<CacheResult<Product[]>>;
  /** Chamado após o COMMIT de um checkout aceito (Fase 2). */
  invalidate(): void;
}

export interface CatalogServiceDeps {
  repository: CatalogRepository;
  cacheTtlMs: number;
  logger: FastifyBaseLogger;
  now?: () => number;
}

export function createCatalogService(deps: CatalogServiceDeps): CatalogService {
  const cache = new SingleFlightCache<Product[]>({
    ttlMs: deps.cacheTtlMs,
    now: deps.now,
    load: () => deps.repository.listProducts(),
    onStaleFallback: (err) =>
      deps.logger.warn(
        { err, event: 'catalog.cache.stale_fallback' },
        'falha ao carregar o catálogo; servindo valor vencido do cache',
      ),
  });

  return {
    listProducts: () => cache.get(),
    invalidate: () => cache.invalidate(),
  };
}
