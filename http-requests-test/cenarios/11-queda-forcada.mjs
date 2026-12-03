// Queda forçada: um kill -9 no meio da chamada ao ERP desfaz a transação do worker.
// Quando a API sobe de novo, o evento é processado outra vez, sem nota duplicada.
export default {
  titulo: 'Queda forçada (kill -9 no meio do faturamento)',
  modo: 'erp-demorado',
  async executar(ctx) {
    ctx.passo('POST /checkout');
    const { orderId } = await ctx.checkoutAceito([{ productId: 2, quantity: 1 }]);
    await ctx.aguardar(1800, 'o worker pega o evento e chama o ERP, que leva 3 s');

    ctx.passo('Mata a API com kill -9 (SIGKILL), sem shutdown');
    const saida = await ctx.encerrarApi('SIGKILL');
    const noMeio = ctx.sql(`SELECT o.status, x.status, x.attempts FROM orders o JOIN outbox x ON x.order_id = o.id WHERE o.id = ${orderId}`)[0];

    ctx.igual(saida.signal, 'SIGKILL', 'Processo morreu por SIGKILL');
    ctx.verificar(!ctx.logs().some((l) => l.event === 'server.shutdown'), 'Nenhum server.shutdown nos logs (não houve shutdown)');
    ctx.igual(noMeio, ['PAGO', 'PENDENTE', '0'], 'Banco: pedido PAGO, evento PENDENTE com 0 tentativas (a transação foi desfeita)');

    await ctx.subirApi('erp-demorado');
    const final = await ctx.esperarStatus(orderId, 'FATURADO', 10000);
    ctx.igual(
      [final.attempts, final.invoiceId],
      [1, `NF-${orderId}`],
      `Depois de subir: FATURADO na tentativa 1, nota NF-${orderId}`,
    );
    ctx.igual(
      ctx.logs().filter((l) => l.orderId === orderId && l.event === 'worker.invoiced').length,
      1,
      'worker.invoiced aparece uma vez só',
    );
    ctx.anexarLogsDoPedido(orderId);
  },
};
