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

    // Reprocessamento, como no runbook do README: com o ERP de volta, o evento volta para a fila
    // com outbox.attempts zerado (3 chances novas); orders.attempts continua como histórico.
    await ctx.encerrarApi('SIGINT');
    ctx.passo('Para a API (Ctrl+C)');
    await ctx.subirApi('normal');
    ctx.sql(
      `UPDATE outbox SET status = 'PENDENTE', attempts = 0, next_attempt_at = now()
        WHERE status = 'DLQ' AND order_id IN (${orderId})`,
    );
    ctx.passo('Reprocessa a DLQ com o SQL do runbook (PENDENTE e outbox.attempts = 0)');
    const final = await ctx.esperarStatus(orderId, 'FATURADO', 10000);

    ctx.igual(
      [final.status, final.invoiceId],
      ['FATURADO', `NF-${orderId}`],
      `Depois do reprocessamento: FATURADO, nota NF-${orderId}`,
    );
    ctx.igual(final.attempts, 4, 'Pedido: 4 tentativas no histórico (orders.attempts: 3 falhas + 1 sucesso)');
    ctx.igual(
      ctx.sql(`SELECT status, attempts FROM outbox WHERE order_id = ${orderId}`),
      [['PROCESSADO', '1']],
      'Outbox: PROCESSADO na 1ª tentativa depois de zerar (outbox.attempts recomeçou do zero)',
    );
    const depois = await ctx.metricas();
    ctx.igual(depois.get('outbox_events{status="DLQ"}'), 0, 'Métrica: DLQ de volta a 0 (passo 5 do runbook)');
    ctx.anexarLogsDoPedido(orderId);
  },
};
