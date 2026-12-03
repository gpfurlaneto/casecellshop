// Evento repetido (entrega "pelo menos uma vez"): se o evento de um pedido já faturado
// voltar para a fila, o worker o ignora e não chama o ERP de novo.
export default {
  titulo: 'Evento repetido não fatura duas vezes',
  modo: 'normal',
  async executar(ctx) {
    ctx.passo('POST /checkout');
    const { orderId } = await ctx.checkoutAceito([{ productId: 5, quantity: 1 }]);
    const antes = await ctx.esperarStatus(orderId, 'FATURADO', 10000);

    ctx.sql(`UPDATE outbox SET status = 'PENDENTE', next_attempt_at = now() WHERE order_id = ${orderId}`);
    ctx.passo('Devolve o evento do pedido para a fila (SQL: status PENDENTE)');
    await ctx.esperarLog(
      'Espera o worker pegar o evento de novo',
      (l) => l.orderId === orderId && l.event === 'worker.skipped_already_invoiced',
      10000,
    );
    const depois = await ctx.statusDoPedido(orderId);

    ctx.verificar(true, 'Worker registrou worker.skipped_already_invoiced');
    ctx.igual(
      ctx.logs().filter((l) => l.orderId === orderId && l.event === 'worker.invoiced').length,
      1,
      'worker.invoiced aparece uma vez só',
    );
    ctx.igual(depois, antes, `Status igual ao de antes (FATURADO, nota ${antes.invoiceId})`);
    ctx.igual(ctx.sql(`SELECT status FROM outbox WHERE order_id = ${orderId}`), [['PROCESSADO']], 'Evento da outbox: PROCESSADO de novo');

    const m = await ctx.metricas();
    ctx.igual(m.get('worker_processed_total{result="skipped"}'), 1, 'Métrica: 1 ignorado (já faturado)');
    ctx.igual(m.get('erp_call_duration_seconds_count{result="success"}'), 1, 'Métrica: o ERP foi chamado uma vez só');
    ctx.anexarLogsDoPedido(orderId);
    ctx.anexarMetricas(m);
  },
};
