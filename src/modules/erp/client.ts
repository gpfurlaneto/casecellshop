/** Códigos de falha do ERP. Ficam no início do last_error ("<CODIGO>: <mensagem>"). */
export type ErpErrorCode = 'ERP_TIMEOUT' | 'ERP_UNAVAILABLE';

export class ErpError extends Error {
  constructor(
    public readonly code: ErpErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ErpError';
  }
}

export interface InvoiceRequest {
  /** Chave idempotente: a mesma chave devolve a mesma nota (aqui, o orderId). */
  idempotencyKey: string;
  payload: unknown;
}

export interface InvoiceResult {
  invoiceId: string;
}

/** Cliente do ERP. O signal é abortado quando a chamada excede o timeout. */
export interface ErpClient {
  invoice(request: InvoiceRequest, signal: AbortSignal): Promise<InvoiceResult>;
}

/**
 * Chama o ERP com timeout. A promessa é rejeitada com ERP_TIMEOUT assim que o prazo vence, mesmo
 * que o cliente ignore o signal. Qualquer erro que não seja ErpError vira ERP_UNAVAILABLE.
 */
export async function invoiceWithTimeout(
  erp: ErpClient,
  request: InvoiceRequest,
  timeoutMs: number,
): Promise<InvoiceResult> {
  const signal = AbortSignal.timeout(timeoutMs);
  let onAbort!: () => void;
  const timedOut = new Promise<never>((_, reject) => {
    onAbort = () => reject(new ErpError('ERP_TIMEOUT', `sem resposta em ${timeoutMs} ms`));
    signal.addEventListener('abort', onAbort, { once: true });
  });

  try {
    return await Promise.race([erp.invoice(request, signal), timedOut]);
  } catch (err) {
    if (err instanceof ErpError) throw err;
    if (signal.aborted) throw new ErpError('ERP_TIMEOUT', `sem resposta em ${timeoutMs} ms`);
    throw new ErpError('ERP_UNAVAILABLE', err instanceof Error ? err.message : String(err));
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}
