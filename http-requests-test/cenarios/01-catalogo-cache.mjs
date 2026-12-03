// Catálogo com cache: a primeira leitura vai ao banco (MISS), a segunda vem do cache (HIT),
// e um checkout invalida o cache (a próxima leitura é MISS de novo, com o estoque novo).
export default {
  titulo: 'Catálogo com cache',
  modo: 'normal',
  async executar(ctx) {
    ctx.passo('GET /products');
    const r1 = await ctx.http('GET', '/products');
    ctx.passo('GET /products de novo');
    const r2 = await ctx.http('GET', '/products');
    const antes = r2.body.items.find((p) => p.productId === 1).available;

    ctx.passo('POST /checkout (1 unidade do produto 1): deve invalidar o cache');
    await ctx.checkout([{ productId: 1, quantity: 1 }]);
    ctx.passo('GET /products depois do checkout');
    const r3 = await ctx.http('GET', '/products');
    const depois = r3.body.items.find((p) => p.productId === 1).available;

    ctx.igual(r1.headers.get('x-cache'), 'MISS', '1ª leitura: X-Cache MISS (foi ao banco)');
    ctx.igual(r2.headers.get('x-cache'), 'HIT', '2ª leitura: X-Cache HIT (veio do cache)');
    ctx.igual(r3.headers.get('x-cache'), 'MISS', 'Depois do checkout: X-Cache MISS (cache invalidado)');
    ctx.igual(depois, antes - 1, `Estoque do produto 1 já aparece atualizado (${antes} → ${antes - 1})`);

    const m = await ctx.metricas();
    ctx.igual(m.get('products_cache_total{result="hit"}'), 1, 'Métrica: 1 hit');
    ctx.igual(m.get('products_cache_total{result="miss"}'), 2, 'Métrica: 2 miss');
    ctx.anexarMetricas(m);
  },
};
