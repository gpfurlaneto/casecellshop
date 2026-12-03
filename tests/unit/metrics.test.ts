import { describe, expect, it } from 'vitest';
import { createMetrics, type OutboxStats } from '../../src/shared/metrics.js';

describe('gauges da outbox', () => {
  it('uma única leitura do banco por scrape, compartilhada pelos dois gauges', async () => {
    let calls = 0;
    const metrics = createMetrics({
      defaultMetrics: false,
      outboxStats: async () => {
        calls++;
        return { pending: 3, dlq: 1, oldestPendingAgeSeconds: 42 };
      },
    });

    const text = await metrics.registry.metrics();
    expect(calls).toBe(1);
    expect(text).toContain('outbox_events{status="PENDENTE"} 3');
    expect(text).toContain('outbox_events{status="DLQ"} 1');
    expect(text).toContain('outbox_oldest_pending_age_seconds 42');

    await metrics.registry.metrics();
    expect(calls).toBe(2);
  });

  it('se o banco falhar, mantém os últimos valores e avisa o erro (sem derrubar o /metrics)', async () => {
    const results: Array<OutboxStats | Error> = [
      { pending: 5, dlq: 2, oldestPendingAgeSeconds: 10 },
      new Error('banco fora'),
    ];
    const errors: unknown[] = [];
    const metrics = createMetrics({
      defaultMetrics: false,
      outboxStats: async () => {
        const next = results.shift()!;
        if (next instanceof Error) throw next;
        return next;
      },
      onOutboxStatsError: (err) => errors.push(err),
    });

    await metrics.registry.metrics();
    const text = await metrics.registry.metrics();
    expect(errors).toHaveLength(1);
    expect(text).toContain('outbox_events{status="PENDENTE"} 5');
    expect(text).toContain('outbox_events{status="DLQ"} 2');
    expect(text).toContain('outbox_oldest_pending_age_seconds 10');
  });

  it('sem outboxStats, os gauges não são registrados', async () => {
    const metrics = createMetrics({ defaultMetrics: false });
    expect(await metrics.registry.metrics()).not.toContain('outbox_events');
  });
});
