// Banco fora do ar: o catálogo serve a última lista (STALE), as rotas que precisam do banco
// respondem 500 sem detalhes internos, o worker continua vivo, e tudo volta sozinho com o banco.
export default {
  titulo: 'Banco fora do ar',
  modo: 'cache-curto',
  async executar(ctx) {
    ctx.passo('GET /products com o banco no ar');
    await ctx.http('GET', '/products');
    ctx.passo('POST /checkout com o banco no ar');
    const { orderId } = await ctx.checkoutAceito([{ productId: 3, quantity: 1 }]);
    await ctx.esperarStatus(orderId, 'FATURADO', 10000);

    await ctx.pararBanco();
    try {
      await ctx.aguardar(1200, 'o cache do catálogo vence (1 s)');
      ctx.passo('GET /products com o banco fora');
      const stale = await ctx.http('GET', '/products');
      ctx.passo('GET /orders/:id/status com o banco fora');
      const status = await ctx.http('GET', `/orders/${orderId}/status`);
      ctx.passo('POST /checkout com o banco fora');
      const checkout = await ctx.checkout([{ productId: 3, quantity: 1 }]);
      await ctx.aguardar(2500, 'o worker tenta ler a outbox algumas vezes');

      ctx.igual([stale.status, stale.headers.get('x-cache')], [200, 'STALE'], 'Catálogo: 200 com X-Cache STALE (lista antiga em vez de erro)');
      ctx.verificar(Array.isArray(stale.body.items) && stale.body.items.length > 0, 'Catálogo: a lista veio preenchida');
      ctx.igual([status.status, status.body.error?.code], [500, 'INTERNAL_ERROR'], 'Status do pedido: 500 INTERNAL_ERROR');
      ctx.igual([checkout.status, checkout.body.error?.code], [500, 'INTERNAL_ERROR'], 'Checkout: 500 INTERNAL_ERROR');
      ctx.verificar(
        !/ECONN|postgres|pg_|terminat/i.test(JSON.stringify([status.body, checkout.body])),
        'Respostas 500 sem detalhes internos (o erro de conexão fica só no log)',
      );
      ctx.verificar(ctx.logs().some((l) => l.event === 'worker.cycle_error'), 'Worker registra worker.cycle_error e continua vivo');
    } finally {
      await ctx.ligarBanco();
    }

    const voltou = await ctx.esperarAte(
      'Espera o catálogo voltar a ler do banco',
      async () => {
        const r = await ctx.http('GET', '/products');
        return r.headers.get('x-cache') === 'MISS' ? r : null;
      },
      15000,
    );
    ctx.passo('POST /checkout com o banco de volta');
    const novo = await ctx.checkout([{ productId: 3, quantity: 1 }]);
    const final = novo.status === 202 ? await ctx.esperarStatus(novo.body.orderId, 'FATURADO', 10000) : null;

    ctx.igual(voltou.status, 200, 'Banco de volta: catálogo 200 com X-Cache MISS');
    ctx.igual([novo.status, final?.status], [202, 'FATURADO'], 'Banco de volta: novo checkout aceito e faturado (worker se recuperou sozinho)');

    const m = await ctx.metricas();
    ctx.igual(m.get('products_cache_total{result="stale"}'), 1, 'Métrica: 1 stale');
    ctx.igual(m.get('checkout_total{result="error"}'), 1, 'Métrica: 1 checkout com erro');
    ctx.anexarLogsDosEventos('Logs de erro', ['catalog.cache.stale_fallback', 'http.error', 'worker.cycle_error', 'db.pool_error'], 8);
    ctx.anexarMetricas(m);
  },
};
