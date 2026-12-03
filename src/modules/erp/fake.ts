import { ErpError, type ErpClient } from './client.js';

export interface FakeErpOptions {
  /** Probabilidade de falha de cada chamada, de 0 (nunca) a 1 (sempre). */
  failureRate: number;
  minLatencyMs: number;
  maxLatencyMs: number;
  /** Gerador de aleatórios injetável (testes). Padrão: Math.random. */
  random?: () => number;
}

/**
 * ERP fake: responde depois de uma latência aleatória e falha com a probabilidade configurada.
 * A nota é determinística (NF-<idempotencyKey>): a mesma chave sempre devolve a mesma nota,
 * então reenviar um pedido (retry após timeout, evento duplicado) não gera uma segunda nota.
 */
export function createFakeErp(options: FakeErpOptions): ErpClient {
  const random = options.random ?? Math.random;
  return {
    async invoice(request, signal) {
      const span = options.maxLatencyMs - options.minLatencyMs;
      await sleep(options.minLatencyMs + Math.round(random() * span), signal);
      if (random() < options.failureRate) {
        throw new ErpError('ERP_UNAVAILABLE', 'ERP indisponível (falha simulada)');
      }
      return { invoiceId: `NF-${request.idempotencyKey}` };
    },
  };
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}
