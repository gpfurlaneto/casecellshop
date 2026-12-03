// ERP fora do ar: o worker tenta 3 vezes (retry) e manda o evento para a DLQ. O pedido não se
// perde: fica PAGO. Depois que o ERP volta, o reprocessamento da DLQ fatura o pedido.
export default {
  titulo: 'ERP falhando: retry, DLQ e reprocessamento',
  modo: 'erp-falhando',
  async executar(ctx) {
    ctx.passo('POST /checkout');
    const { orderId } = await ctx.checkoutAceito([{ productId: 7, quantity: 1 }]);
    await ctx.esperarLog('Espera o evento ir para a DLQ', (l) => l.orderId === orderId && l.event === 'worker.dlq', 15000);

    const s = await ctx.statusDoPedido(orderId);
    const tentativas = ctx.logs().filter((l) => l.orderId === orderId && l.attempt).map((l) => `${l.event}:${l.attempt}:${l.errorCode}`);
    ctx.igual(
      tentativas,
      ['worker.retry_scheduled:1:ERP_UNAVAILABLE', 'worker.retry_scheduled:2:ERP_UNAVAILABLE', 'worker.dlq:3:ERP_UNAVAILABLE'],
      'Logs: retry (1), retry (2), DLQ (3), todos ERP_UNAVAILABLE',
    );
    ctx.igual([s.status, s.attempts, s.invoiceId], ['PAGO', 3, null], 'Pedido continua PAGO, 3 tentativas, sem nota');
    const [linha] = ctx.sql(`SELECT status, attempts, last_error FROM outbox WHERE order_id = ${orderId}`);
    ctx.igual(linha.slice(0, 2), ['DLQ', '3'], 'Outbox: status DLQ, 3 tentativas');
    ctx.verificar(linha[2]?.startsWith('ERP_UNAVAILABLE'), `Outbox: último erro "${linha[2]}"`);

    const m = await ctx.metricas();
    ctx.igual(m.get('worker_processed_total{result="retried"}'), 2, 'Métrica: 2 retries');
    ctx.igual(m.get('worker_processed_total{result="dlq"}'), 1, 'Métrica: 1 para a DLQ');
    ctx.igual(m.get('erp_call_duration_seconds_count{result="error"}'), 3, 'Métrica: 3 chamadas ao ERP com erro');
    ctx.igual(m.get('outbox_events{status="DLQ"}'), 1, 'Métrica: 1 evento na DLQ');
    ctx.anexarMetricas(m, 'Métricas com o ERP fora (diferentes de zero)');

    // Reprocessamento: o runbook manda esperar o ERP voltar e devolver a DLQ para a fila.
    await ctx.encerrarApi('SIGINT');
    ctx.passo('Para a API (Ctrl+C)');
    await ctx.subirApi('normal');
    ctx.sql("UPDATE outbox SET status = 'PENDENTE', next_attempt_at = now() WHERE status = 'DLQ'");
    ctx.passo('Reprocessa a DLQ (SQL: eventos DLQ → PENDENTE)');
    const final = await ctx.esperarStatus(orderId, 'FATURADO', 10000);

    ctx.igual(
      [final.status, final.attempts, final.invoiceId],
      ['FATURADO', 4, `NF-${orderId}`],
      `Depois do reprocessamento: FATURADO na 4ª tentativa, nota NF-${orderId}`,
    );
    ctx.anexarLogsDoPedido(orderId);
  },
};
