// Shutdown gracioso: um Ctrl+C (SIGINT) no meio da chamada ao ERP espera o pedido em
// andamento terminar antes de encerrar o processo.
export default {
  titulo: 'Shutdown gracioso (Ctrl+C no meio do faturamento)',
  modo: 'erp-demorado',
  async executar(ctx) {
    ctx.passo('POST /checkout');
    const { orderId } = await ctx.checkoutAceito([{ productId: 1, quantity: 1 }]);
    await ctx.aguardar(1800, 'o worker pega o evento e chama o ERP, que leva 3 s');

    ctx.passo('Envia Ctrl+C (SIGINT) para a API');
    const inicio = Date.now();
    const saida = await ctx.encerrarApi('SIGINT');
    const duracao = (Date.now() - inicio) / 1000;

    const eventos = ctx.logs().filter((l) => ['server.shutdown', 'worker.invoiced', 'worker.stopped'].includes(l.event)).map((l) => l.event);
    ctx.igual(eventos, ['server.shutdown', 'worker.invoiced', 'worker.stopped'], 'Logs: server.shutdown → worker.invoiced → worker.stopped');
    ctx.verificar(duracao > 0.5, `O processo esperou o ERP antes de sair (${duracao.toFixed(1)} s depois do Ctrl+C)`);
    ctx.igual(saida.code, 0, 'Processo saiu com código 0');
    ctx.igual(
      ctx.sql(`SELECT status, invoice_id FROM orders WHERE id = ${orderId}`),
      [['FATURADO', `NF-${orderId}`]],
      `Banco: pedido FATURADO com nota NF-${orderId}, mesmo com a API parada`,
    );
    ctx.anexarLogsDosEventos('Logs do encerramento', ['server.shutdown', 'worker.invoiced', 'worker.stopped']);
  },
};
