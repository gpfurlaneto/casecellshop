import type { FastifyBaseLogger } from 'fastify';
import type { Pool } from 'pg';
import { ErpError, invoiceWithTimeout, type ErpClient } from '../erp/client.js';
import {
  claimNextEvent,
  lockOrderStatus,
  markEventSkipped,
  markFailed,
  markInvoiced,
} from './repository.js';

/** Tentativas por evento: na 3ª falha o evento vai para DLQ. */
export const MAX_ATTEMPTS = 3;

export interface WorkerDeps {
  pool: Pool;
  erp: ErpClient;
  logger: FastifyBaseLogger;
  pollIntervalMs: number;
  /** Máximo de eventos por ciclo. */
  batchSize: number;
  retryDelayMs: number;
  erpTimeoutMs: number;
}

export interface Worker {
  /** Começa a agendar ciclos (o primeiro roda logo). */
  start(): void;
  /** Para de agendar e espera o evento em andamento terminar (não pega o próximo do lote). */
  stop(): Promise<void>;
  /** Roda um ciclo: processa até batchSize eventos e devolve quantos processou. */
  runOnce(): Promise<number>;
}

/**
 * Worker da outbox: envia os pedidos pagos ao ERP. Cada evento é processado na sua própria
 * transação: trava a linha (SKIP LOCKED), chama o ERP e grava o resultado antes do COMMIT.
 * A transação fica aberta durante a chamada ao ERP (limitada pelo timeout): aceitável nesta
 * entrega, não em produção (ver DESIGN.md, decisão 8).
 */
export function createWorker(deps: WorkerDeps): Worker {
  let running = false;
  /** Ligado no stop(): o ciclo em andamento termina o evento atual e não pega o próximo. */
  let stopping = false;
  let timer: NodeJS.Timeout | undefined;
  let currentCycle: Promise<void> | undefined;

  async function runOnce(): Promise<number> {
    let processed = 0;
    while (processed < deps.batchSize && !stopping) {
      if (!(await processNext())) break;
      processed++;
    }
    return processed;
  }

  /** Processa um evento. Devolve false se não havia evento pendente e vencido. */
  async function processNext(): Promise<boolean> {
    const client = await deps.pool.connect();
    let broken = false;
    try {
      await client.query('BEGIN');
      const event = await claimNextEvent(client);
      if (!event) {
        await client.query('ROLLBACK');
        return false;
      }

      const log = deps.logger.child({ orderId: event.orderId, correlationId: event.correlationId });
      const attempt = event.attempts + 1;

      if ((await lockOrderStatus(client, event.orderId)) !== 'PAGO') {
        await markEventSkipped(client, event.id);
        await client.query('COMMIT');
        log.info(
          { event: 'worker.skipped_already_invoiced', outboxId: event.id },
          'pedido já faturado; evento fechado sem chamar o ERP',
        );
        return true;
      }

      try {
        const { invoiceId } = await invoiceWithTimeout(
          deps.erp,
          { idempotencyKey: String(event.orderId), payload: event.payload },
          deps.erpTimeoutMs,
        );
        const updated = await markInvoiced(client, event, invoiceId);
        await client.query('COMMIT');
        if (!updated) {
          log.warn(
            { event: 'worker.order_not_updated', outboxId: event.id, invoiceId },
            'pedido não estava PAGO ao gravar a nota',
          );
        }
        log.info({ event: 'worker.invoiced', invoiceId, attempt }, 'pedido faturado');
      } catch (err) {
        if (!(err instanceof ErpError)) throw err; // erro de banco: ROLLBACK e o ciclo loga
        const dlq = attempt >= MAX_ATTEMPTS;
        await markFailed(client, event, `${err.code}: ${err.message}`, {
          dlq,
          retryDelayMs: deps.retryDelayMs,
        });
        await client.query('COMMIT');
        if (dlq) {
          log.error(
            { event: 'worker.dlq', attempt, errorCode: err.code, outboxId: event.id },
            `falha no ERP; tentativas esgotadas, evento na DLQ: ${err.message}`,
          );
        } else {
          log.warn(
            {
              event: 'worker.retry_scheduled',
              attempt,
              errorCode: err.code,
              retryInMs: deps.retryDelayMs,
            },
            `falha no ERP; nova tentativa agendada: ${err.message}`,
          );
        }
      }
      return true;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        broken = true; // conexão em estado desconhecido: descarta em vez de devolver ao pool
      }
      throw err;
    } finally {
      client.release(broken);
    }
  }

  async function cycle(): Promise<void> {
    try {
      await runOnce();
    } catch (err) {
      deps.logger.error({ err, event: 'worker.cycle_error' }, 'erro no ciclo do worker');
    }
  }

  function schedule(delayMs: number) {
    timer = setTimeout(() => {
      timer = undefined;
      currentCycle = cycle().finally(() => {
        currentCycle = undefined;
        if (running) schedule(deps.pollIntervalMs);
      });
    }, delayMs);
  }

  return {
    runOnce,
    start() {
      if (running) return;
      running = true;
      stopping = false;
      deps.logger.info({ event: 'worker.started' }, 'worker da outbox iniciado');
      schedule(0);
    },
    async stop() {
      if (!running) return;
      running = false;
      stopping = true;
      if (timer) clearTimeout(timer);
      timer = undefined;
      await currentCycle;
      deps.logger.info({ event: 'worker.stopped' }, 'worker da outbox parado');
    },
  };
}
