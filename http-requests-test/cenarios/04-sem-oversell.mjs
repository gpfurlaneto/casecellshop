// Sem oversell: com 5 unidades em estoque, 20 compras simultâneas resultam em exatamente
// 5 aceitas e 15 recusadas (409), e o estoque termina em 0, nunca negativo.
export default {
  titulo: 'Sem oversell (compras simultâneas)',
  modo: 'normal',
  async executar(ctx) {
    ctx.sql('UPDATE stock SET available = 5 WHERE product_id = 4');
    ctx.passo('Deixa o produto 4 com 5 unidades em estoque (SQL)');

    ctx.passo('20 POST /checkout simultâneos, 1 unidade cada, chaves diferentes');
    const respostas = await Promise.all(
      Array.from({ length: 20 }, () => ctx.checkout([{ productId: 4, quantity: 1 }])),
    );
    const aceitos = respostas.filter((r) => r.status === 202).length;
    const recusados = respostas.filter((r) => r.status === 409 && r.body.error?.code === 'OUT_OF_STOCK').length;

    ctx.igual(aceitos, 5, '5 compras aceitas (202)');
    ctx.igual(recusados, 15, '15 compras recusadas (409 OUT_OF_STOCK)');
    ctx.igual(ctx.sqlNumero('SELECT available FROM stock WHERE product_id = 4'), 0, 'Estoque final: 0 (nunca negativo)');
    ctx.igual(ctx.sqlNumero('SELECT count(*) FROM orders'), 5, 'Banco: 5 pedidos');
    ctx.igual(ctx.sqlNumero('SELECT count(*) FROM outbox'), 5, 'Outbox: 5 eventos (só dos aceitos)');

    const m = await ctx.metricas();
    ctx.igual(m.get('checkout_total{result="accepted"}'), 5, 'Métrica: 5 aceitos');
    ctx.igual(m.get('checkout_total{result="out_of_stock"}'), 15, 'Métrica: 15 sem estoque');
    ctx.anexarMetricas(m);
  },
};
