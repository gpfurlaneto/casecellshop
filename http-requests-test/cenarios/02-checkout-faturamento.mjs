// Caminho feliz: o checkout responde 202 na hora (PAGO) e o worker fatura no ERP depois (FATURADO).
export default {
  titulo: 'Checkout e faturamento',
  modo: 'normal',
  async executar(ctx) {
    const estoqueAntes = ctx.sqlNumero('SELECT available FROM stock WHERE product_id = 2');

    ctx.passo('POST /checkout (2 unidades do produto 2)');
    const r = await ctx.checkout([{ productId: 2, quantity: 2 }]);
    const { orderId } = r.body;
    ctx.passo('GET /orders/:id/status logo em seguida');
    const logo = await ctx.statusDoPedido(orderId);
    const final = await ctx.esperarStatus(orderId, 'FATURADO', 10000);

    ctx.igual(r.status, 202, 'Checkout responde 202 (aceito, faturamento assíncrono)');
    ctx.igual(r.body.status, 'PAGO', 'Resposta do checkout: status PAGO');
    ctx.igual(logo.status, 'PAGO', 'Logo depois: ainda PAGO (o ERP ainda não respondeu)');
    ctx.igual(
      ctx.sqlNumero('SELECT available FROM stock WHERE product_id = 2'),
      estoqueAntes - 2,
      `Estoque baixado no checkout (${estoqueAntes} → ${estoqueAntes - 2})`,
    );
    ctx.igual(
      { status: final.status, attempts: final.attempts, invoiceId: final.invoiceId },
      { status: 'FATURADO', attempts: 1, invoiceId: `NF-${orderId}` },
      `Depois: FATURADO na 1ª tentativa, nota NF-${orderId}`,
    );
    ctx.igual(
      ctx.sql(`SELECT status FROM outbox WHERE order_id = ${orderId}`),
      [['PROCESSADO']],
      'Evento da outbox: PROCESSADO',
    );
    const eventos = ctx.logs().filter((l) => l.orderId === orderId).map((l) => l.event);
    ctx.igual(eventos, ['checkout.accepted', 'worker.invoiced'], 'Logs do pedido: checkout.accepted → worker.invoiced');

    const m = await ctx.metricas();
    ctx.igual(m.get('checkout_total{result="accepted"}'), 1, 'Métrica: 1 checkout aceito');
    ctx.igual(m.get('worker_processed_total{result="invoiced"}'), 1, 'Métrica: 1 faturado');
    ctx.igual(m.get('erp_call_duration_seconds_count{result="success"}'), 1, 'Métrica: 1 chamada ao ERP com sucesso');
    ctx.anexarLogsDoPedido(orderId);
    ctx.anexarMetricas(m);
  },
};
