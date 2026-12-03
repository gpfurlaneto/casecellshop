/**
 * Cache em memória de um único valor (a lista de produtos), com:
 * - TTL: o valor é servido (HIT) até expirar;
 * - single-flight (anti-stampede): com o cache vazio ou vencido, só uma carga vai ao banco
 *   e os demais requests aguardam a mesma Promise;
 * - erro não é cacheado: se a carga falhar, a próxima chamada tenta de novo;
 * - fallback stale: se a carga falhar e existir um valor antigo (mesmo vencido), ele é servido (STALE);
 * - invalidate(): marca o valor como vencido (mantém para o fallback) e descarta cargas em andamento.
 */
export type CacheStatus = 'HIT' | 'MISS' | 'STALE';

export interface CacheResult<T> {
  value: T;
  status: CacheStatus;
}

export interface SingleFlightCacheOptions<T> {
  ttlMs: number;
  load: () => Promise<T>;
  /** Relógio injetável (testes). */
  now?: () => number;
  /** Chamado quando a carga falha e um valor antigo é servido. */
  onStaleFallback?: (err: unknown) => void;
}

export class SingleFlightCache<T> {
  private entry: { value: T; expiresAt: number } | undefined;
  private inFlight: Promise<CacheResult<T>> | undefined;
  /** Incrementado no invalidate(): cargas iniciadas antes dele não gravam no cache. */
  private generation = 0;
  private readonly now: () => number;

  constructor(private readonly options: SingleFlightCacheOptions<T>) {
    this.now = options.now ?? Date.now;
  }

  get(): Promise<CacheResult<T>> {
    if (this.entry && this.now() < this.entry.expiresAt) {
      return Promise.resolve({ value: this.entry.value, status: 'HIT' });
    }
    if (!this.inFlight) {
      const flight = this.refresh().finally(() => {
        if (this.inFlight === flight) this.inFlight = undefined;
      });
      this.inFlight = flight;
    }
    return this.inFlight;
  }

  invalidate(): void {
    this.generation++;
    this.inFlight = undefined;
    if (this.entry) this.entry.expiresAt = 0;
  }

  private async refresh(): Promise<CacheResult<T>> {
    const generation = this.generation;
    try {
      const value = await this.options.load();
      if (generation === this.generation) {
        this.entry = { value, expiresAt: this.now() + this.options.ttlMs };
      }
      return { value, status: 'MISS' };
    } catch (err) {
      if (this.entry) {
        this.options.onStaleFallback?.(err);
        return { value: this.entry.value, status: 'STALE' };
      }
      throw err;
    }
  }
}
