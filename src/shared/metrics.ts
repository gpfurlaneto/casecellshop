import { collectDefaultMetrics, Counter, Gauge, Histogram, Registry } from 'prom-client';

/** Retrato da outbox, lido do banco a cada scrape do /metrics. */
export interface OutboxStats {
  pending: number;
  dlq: number;
  /** Idade (s) do evento PENDENTE mais antigo; 0 se não houver. */
  oldestPendingAgeSeconds: number;
}

export interface MetricsOptions {
  /** Métricas padrão do processo (CPU, memória, event loop). Padrão: true. */
  defaultMetrics?: boolean;
  /** Fonte dos gauges da outbox. Sem ela, os gauges não são registrados. */
  outboxStats?: () => Promise<OutboxStats>;
  /** Chamado quando a leitura da outbox falha (os gauges mantêm o último valor). */
  onOutboxStatsError?: (err: unknown) => void;
}

export type CacheResultLabel = 'hit' | 'miss' | 'stale';
export type CheckoutResultLabel =
  | 'accepted'
  | 'replayed'
  | 'out_of_stock'
  | 'product_not_found'
  | 'idempotency_key_reused'
  | 'invalid'
  | 'error';
export type WorkerResultLabel = 'invoiced' | 'retried' | 'dlq' | 'skipped';
export type ErpResultLabel = 'success' | 'error' | 'timeout';

export interface Metrics {
  /** Registry único: API e worker registram aqui, e o /metrics expõe tudo. */
  registry: Registry;
  httpRequestDuration: Histogram<'method' | 'route' | 'status_code'>;
  productsCache: Counter<'result'>;
  checkout: Counter<'result'>;
  workerProcessed: Counter<'result'>;
  erpCallDuration: Histogram<'result'>;
}

/** Buckets padrão do prom-client mais 0,3 s (limite do SLO da vitrine). */
export const HTTP_DURATION_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.3, 0.5, 1, 2.5, 5, 10];
/** Até 10 s porque o timeout do ERP é configurável (padrão 2 s). */
export const ERP_DURATION_BUCKETS = [0.05, 0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 5, 10];

export function createMetrics(options: MetricsOptions = {}): Metrics {
  const registry = new Registry();
  if (options.defaultMetrics ?? true) collectDefaultMetrics({ register: registry });

  const metrics: Metrics = {
    registry,
    httpRequestDuration: new Histogram({
      name: 'http_request_duration_seconds',
      help: 'Latência das requisições HTTP por rota e status',
      labelNames: ['method', 'route', 'status_code'],
      buckets: HTTP_DURATION_BUCKETS,
      registers: [registry],
    }),
    productsCache: new Counter({
      name: 'products_cache_total',
      help: 'Resultado do cache do catálogo (hit, miss ou stale)',
      labelNames: ['result'],
      registers: [registry],
    }),
    checkout: new Counter({
      name: 'checkout_total',
      help: 'Resultado de cada checkout',
      labelNames: ['result'],
      registers: [registry],
    }),
    workerProcessed: new Counter({
      name: 'worker_processed_total',
      help: 'O que o worker fez com cada evento da outbox',
      labelNames: ['result'],
      registers: [registry],
    }),
    erpCallDuration: new Histogram({
      name: 'erp_call_duration_seconds',
      help: 'Latência e resultado das chamadas ao ERP',
      labelNames: ['result'],
      buckets: ERP_DURATION_BUCKETS,
      registers: [registry],
    }),
  };

  if (options.outboxStats) registerOutboxGauges(registry, options.outboxStats, options);
  return metrics;
}

/**
 * Gauges da outbox, calculados a cada scrape com uma única consulta (os dois gauges aguardam a
 * mesma leitura). Se o banco falhar, mantêm o último valor e o erro é avisado.
 */
function registerOutboxGauges(
  registry: Registry,
  load: () => Promise<OutboxStats>,
  options: MetricsOptions,
) {
  let last: OutboxStats = { pending: 0, dlq: 0, oldestPendingAgeSeconds: 0 };
  let inFlight: Promise<OutboxStats> | undefined;

  function read(): Promise<OutboxStats> {
    inFlight ??= load()
      .then((stats) => (last = stats))
      .catch((err: unknown) => {
        options.onOutboxStatsError?.(err);
        return last;
      })
      .finally(() => {
        inFlight = undefined;
      });
    return inFlight;
  }

  new Gauge({
    name: 'outbox_events',
    help: 'Eventos na outbox por status (PENDENTE inclui os retries agendados; DLQ aguarda reprocessamento)',
    labelNames: ['status'],
    registers: [registry],
    async collect() {
      const stats = await read();
      this.set({ status: 'PENDENTE' }, stats.pending);
      this.set({ status: 'DLQ' }, stats.dlq);
    },
  });

  new Gauge({
    name: 'outbox_oldest_pending_age_seconds',
    help: 'Idade do evento PENDENTE mais antigo da outbox (0 se não houver)',
    registers: [registry],
    async collect() {
      this.set((await read()).oldestPendingAgeSeconds);
    },
  });
}
