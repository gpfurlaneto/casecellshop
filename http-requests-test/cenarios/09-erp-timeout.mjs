// ERP lento: cada chamada passa do timeout (2 s). O worker conta como timeout (não como erro),
// tenta 3 vezes e manda para a DLQ.
export default {
  titulo: 'ERP lento: timeout e DLQ',
  modo: 'erp-lento',
  async executar(ctx) {
    ctx.passo('POST /checkout');
    const { orderId } = await ctx.checkoutAceito([{ productId: 1, quantity: 1 }]);
    await ctx.esperarLog('Espera o evento ir para a DLQ', (l) => l.orderId === orderId && l.event === 'worker.dlq', 20000);

    const s = await ctx.statusDoPedido(orderId);
    const tentativas = ctx.logs().filter((l) => l.orderId === orderId && l.attempt).map((l) => `${l.event}:${l.attempt}:${l.errorCode}`);
    ctx.igual(
      tentativas,
      ['worker.retry_scheduled:1:ERP_TIMEOUT', 'worker.retry_scheduled:2:ERP_TIMEOUT', 'worker.dlq:3:ERP_TIMEOUT'],
      'Logs: retry (1), retry (2), DLQ (3), todos ERP_TIMEOUT',
    );
    ctx.igual([s.status, s.attempts, s.invoiceId], ['PAGO', 3, null], 'Pedido continua PAGO, 3 tentativas, sem nota');
    const [linha] = ctx.sql(`SELECT status, last_error FROM outbox WHERE order_id = ${orderId}`);
    ctx.igual(linha[0], 'DLQ', 'Outbox: status DLQ');
    ctx.verificar(linha[1]?.startsWith('ERP_TIMEOUT'), `Outbox: último erro "${linha[1]}"`);

    const m = await ctx.metricas();
    ctx.igual(m.get('erp_call_duration_seconds_count{result="timeout"}'), 3, 'Métrica: 3 chamadas com timeout');
    ctx.igual(m.get('erp_call_duration_seconds_count{result="error"}') ?? 0, 0, 'Métrica: 0 com erro (timeout é contado à parte)');
    ctx.igual(m.get('worker_processed_total{result="dlq"}'), 1, 'Métrica: 1 para a DLQ');
    ctx.anexarLogsDoPedido(orderId);
    ctx.anexarMetricas(m);
  },
};
