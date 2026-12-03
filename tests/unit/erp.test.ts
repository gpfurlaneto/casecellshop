import { describe, expect, it } from 'vitest';
import { ErpError, invoiceWithTimeout, type ErpClient } from '../../src/modules/erp/client.js';
import { createFakeErp } from '../../src/modules/erp/fake.js';

const request = { idempotencyKey: '42', payload: { orderId: 42 } };
const noTimeout = () => AbortSignal.timeout(10_000);

async function errorOf(promise: Promise<unknown>): Promise<ErpError> {
  const err = await promise.then(
    () => {
      throw new Error('esperava uma falha');
    },
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ErpError);
  return err as ErpError;
}

describe('createFakeErp', () => {
  it('ERP_FAILURE_RATE=0: sempre fatura, e a mesma chave devolve a mesma nota', async () => {
    const erp = createFakeErp({ failureRate: 0, minLatencyMs: 0, maxLatencyMs: 0 });

    const first = await erp.invoice(request, noTimeout());
    const second = await erp.invoice(request, noTimeout());

    expect(first).toEqual({ invoiceId: 'NF-42' });
    expect(second).toEqual(first);
    expect(await erp.invoice({ ...request, idempotencyKey: '43' }, noTimeout())).toEqual({
      invoiceId: 'NF-43',
    });
  });

  it('ERP_FAILURE_RATE=1: sempre falha com ERP_UNAVAILABLE', async () => {
    const erp = createFakeErp({ failureRate: 1, minLatencyMs: 0, maxLatencyMs: 0 });
    for (let i = 0; i < 5; i++) {
      expect((await errorOf(erp.invoice(request, noTimeout()))).code).toBe('ERP_UNAVAILABLE');
    }
  });

  it('a latência fica entre o mínimo e o máximo configurados', async () => {
    const erp = createFakeErp({
      failureRate: 0,
      minLatencyMs: 20,
      maxLatencyMs: 60,
      random: () => 0.5, // latência de 40 ms
    });
    const start = performance.now();
    await erp.invoice(request, noTimeout());
    const elapsed = performance.now() - start;
    expect(elapsed).toBeGreaterThanOrEqual(35);
    expect(elapsed).toBeLessThan(200);
  });

  it('interrompe a espera quando o signal é abortado', async () => {
    const erp = createFakeErp({ failureRate: 0, minLatencyMs: 5_000, maxLatencyMs: 5_000 });
    const start = performance.now();
    await expect(erp.invoice(request, AbortSignal.timeout(20))).rejects.toThrow();
    expect(performance.now() - start).toBeLessThan(1_000);
  });
});

describe('invoiceWithTimeout', () => {
  it('devolve a nota quando o ERP responde dentro do prazo', async () => {
    const erp = createFakeErp({ failureRate: 0, minLatencyMs: 0, maxLatencyMs: 0 });
    expect(await invoiceWithTimeout(erp, request, 1_000)).toEqual({ invoiceId: 'NF-42' });
  });

  it('ERP_TIMEOUT quando o ERP não responde no prazo, mesmo ignorando o signal', async () => {
    const hanging: ErpClient = { invoice: () => new Promise(() => {}) };
    const err = await errorOf(invoiceWithTimeout(hanging, request, 30));
    expect(err.code).toBe('ERP_TIMEOUT');
    expect(err.message).toBe('sem resposta em 30 ms');
  });

  it('ERP_TIMEOUT com o ERP fake lento (latência acima do timeout)', async () => {
    const erp = createFakeErp({ failureRate: 0, minLatencyMs: 500, maxLatencyMs: 500 });
    expect((await errorOf(invoiceWithTimeout(erp, request, 30))).code).toBe('ERP_TIMEOUT');
  });

  it('mantém o código de um ErpError e converte outros erros em ERP_UNAVAILABLE', async () => {
    const failing: ErpClient = {
      invoice: async () => {
        throw new ErpError('ERP_UNAVAILABLE', 'fora do ar');
      },
    };
    const crashing: ErpClient = {
      invoice: async () => {
        throw new TypeError('resposta inválida');
      },
    };
    expect(await errorOf(invoiceWithTimeout(failing, request, 1_000))).toMatchObject({
      code: 'ERP_UNAVAILABLE',
      message: 'fora do ar',
    });
    expect(await errorOf(invoiceWithTimeout(crashing, request, 1_000))).toMatchObject({
      code: 'ERP_UNAVAILABLE',
      message: 'resposta inválida',
    });
  });
});
