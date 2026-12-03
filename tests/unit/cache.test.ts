import { describe, expect, it, vi } from 'vitest';
import { SingleFlightCache } from '../../src/modules/catalog/cache.js';

const TTL = 30_000;

function setup(load: () => Promise<string>) {
  const clock = { now: 1_000_000 };
  const loadSpy = vi.fn(load);
  const onStaleFallback = vi.fn();
  const cache = new SingleFlightCache<string>({
    ttlMs: TTL,
    load: loadSpy,
    now: () => clock.now,
    onStaleFallback,
  });
  return { cache, clock, load: loadSpy, onStaleFallback };
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('SingleFlightCache', () => {
  it('primeira chamada é MISS (vai ao loader) e a segunda é HIT (não vai)', async () => {
    const { cache, load } = setup(async () => 'v1');

    await expect(cache.get()).resolves.toEqual({ value: 'v1', status: 'MISS' });
    await expect(cache.get()).resolves.toEqual({ value: 'v1', status: 'HIT' });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('expira após o TTL: HIT até TTL-1 ms, MISS a partir do TTL', async () => {
    let version = 0;
    const { cache, clock, load } = setup(async () => `v${++version}`);

    await cache.get(); // MISS, carrega v1 em t0
    clock.now += TTL - 1;
    await expect(cache.get()).resolves.toEqual({ value: 'v1', status: 'HIT' });

    clock.now += 1;
    await expect(cache.get()).resolves.toEqual({ value: 'v2', status: 'MISS' });
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('anti-stampede: 20 chamadas simultâneas com cache vazio → 1 ida ao loader', async () => {
    const gate = deferred<string>();
    const { cache, load } = setup(() => gate.promise);

    const calls = Array.from({ length: 20 }, () => cache.get());
    gate.resolve('v1');
    const results = await Promise.all(calls);

    expect(load).toHaveBeenCalledTimes(1);
    expect(results.every((r) => r.value === 'v1')).toBe(true);
  });

  it('anti-stampede também na expiração: 20 chamadas com cache vencido → 1 ida ao loader', async () => {
    let gate = deferred<string>();
    const { cache, clock, load } = setup(() => gate.promise);
    const first = cache.get();
    gate.resolve('v1');
    await first;

    clock.now += TTL;
    gate = deferred<string>();
    const calls = Array.from({ length: 20 }, () => cache.get());
    gate.resolve('v2');
    const results = await Promise.all(calls);

    expect(load).toHaveBeenCalledTimes(2);
    expect(results.every((r) => r.value === 'v2' && r.status === 'MISS')).toBe(true);
  });

  it('erro não fica no cache: sem valor antigo, todos os que aguardavam recebem o erro e a próxima chamada tenta de novo', async () => {
    let fail = true;
    const { cache, load } = setup(async () => {
      if (fail) throw new Error('db down');
      return 'v1';
    });

    const results = await Promise.allSettled([cache.get(), cache.get(), cache.get()]);
    expect(results.every((r) => r.status === 'rejected')).toBe(true);
    expect(load).toHaveBeenCalledTimes(1);

    fail = false;
    await expect(cache.get()).resolves.toEqual({ value: 'v1', status: 'MISS' });
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('fallback stale: cache vencido e loader falhando → serve o valor antigo como STALE', async () => {
    let fail = false;
    const { cache, clock, onStaleFallback } = setup(async () => {
      if (fail) throw new Error('db down');
      return 'v1';
    });
    await cache.get();

    clock.now += TTL;
    fail = true;
    await expect(cache.get()).resolves.toEqual({ value: 'v1', status: 'STALE' });
    expect(onStaleFallback).toHaveBeenCalledTimes(1);
    expect(onStaleFallback.mock.calls[0]![0]).toBeInstanceOf(Error);
  });

  it('fallback stale não renova o TTL: com o loader de volta, a próxima chamada já recarrega', async () => {
    let fail = false;
    let version = 0;
    const { cache, clock } = setup(async () => {
      if (fail) throw new Error('db down');
      return `v${++version}`;
    });
    await cache.get(); // v1

    clock.now += TTL;
    fail = true;
    await expect(cache.get()).resolves.toMatchObject({ status: 'STALE' });

    fail = false;
    await expect(cache.get()).resolves.toEqual({ value: 'v2', status: 'MISS' });
  });

  it('invalidate(): a próxima chamada vai ao loader', async () => {
    let version = 0;
    const { cache, load } = setup(async () => `v${++version}`);
    await cache.get();

    cache.invalidate();
    await expect(cache.get()).resolves.toEqual({ value: 'v2', status: 'MISS' });
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('invalidate() mantém o valor antigo para o fallback stale', async () => {
    let fail = false;
    const { cache } = setup(async () => {
      if (fail) throw new Error('db down');
      return 'v1';
    });
    await cache.get();

    cache.invalidate();
    fail = true;
    await expect(cache.get()).resolves.toEqual({ value: 'v1', status: 'STALE' });
  });

  it('invalidate() durante uma carga: a carga antiga não grava no cache e novas chamadas fazem nova carga', async () => {
    const gates = [deferred<string>(), deferred<string>()];
    let i = 0;
    const { cache, load } = setup(() => gates[i++]!.promise);

    const before = cache.get(); // carga 1 (dado anterior à invalidação)
    cache.invalidate();
    const after = cache.get(); // carga 2 (dado posterior)

    gates[0]!.resolve('old');
    gates[1]!.resolve('new');
    await expect(before).resolves.toEqual({ value: 'old', status: 'MISS' });
    await expect(after).resolves.toEqual({ value: 'new', status: 'MISS' });

    await expect(cache.get()).resolves.toEqual({ value: 'new', status: 'HIT' });
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('carga antiga que termina depois da nova não sobrescreve o valor novo', async () => {
    const gates = [deferred<string>(), deferred<string>()];
    let i = 0;
    const { cache } = setup(() => gates[i++]!.promise);

    const before = cache.get();
    cache.invalidate();
    const after = cache.get();

    gates[1]!.resolve('new');
    await after;
    gates[0]!.resolve('old');
    await before;

    await expect(cache.get()).resolves.toEqual({ value: 'new', status: 'HIT' });
  });
});
