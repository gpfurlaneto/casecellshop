// Idempotency-Key: repetir o mesmo checkout (duplo clique, retry do app) não cria outro pedido,
// não baixa o estoque de novo e não fatura duas vezes. A mesma chave com outro body é recusada.
export default {
  titulo: 'Idempotência do checkout',
  modo: 'normal',
  async executar(ctx) {
    const chave = crypto.randomUUID();
    const itens = [{ productId: 3, quantity: 1 }];
    const estoqueAntes = ctx.sqlNumero('SELECT available FROM stock WHERE product_id = 3');

    ctx.passo('POST /checkout com uma chave nova');
    const r1 = await ctx.checkout(itens, { chave });
    ctx.passo('POST /checkout com a mesma chave e o mesmo body');
    const r2 = await ctx.checkout(itens, { chave });
    ctx.passo('10 POST /checkout simultâneos com a mesma chave e o mesmo body');
    const rajada = await Promise.all(Array.from({ length: 10 }, () => ctx.checkout(itens, { chave })));
    ctx.passo('POST /checkout com a mesma chave e outro body (quantidade 2)');
    const r3 = await ctx.checkout([{ productId: 3, quantity: 2 }], { chave });

    const { orderId } = r1.body;
    await ctx.esperarStatus(orderId, 'FATURADO', 10000);
    await ctx.aguardar(1500, 'tempo para um eventual 2º faturamento aparecer');

    ctx.igual(r1.status, 202, '1ª chamada: 202 com um pedido novo');
    ctx.igual(
      [r2.status, r2.body.orderId, r2.headers.get('idempotent-replayed')],
      [202, orderId, 'true'],
      'Repetição: 202 com o MESMO orderId e o header Idempotent-Replayed: true',
    );
    ctx.verificar(
      rajada.every((r) => r.status === 202 && r.body.orderId === orderId),
      '10 repetições simultâneas: todas 202 com o mesmo orderId',
    );
    ctx.igual([r3.status, r3.body.error?.code], [422, 'IDEMPOTENCY_KEY_REUSED'], 'Mesma chave, outro body: 422 IDEMPOTENCY_KEY_REUSED');
    ctx.igual(ctx.sqlNumero('SELECT count(*) FROM orders'), 1, 'Banco: 1 pedido só');
    ctx.igual(
      ctx.sqlNumero('SELECT available FROM stock WHERE product_id = 3'),
      estoqueAntes - 1,
      `Estoque baixado uma vez só (${estoqueAntes} → ${estoqueAntes - 1})`,
    );

    const m = await ctx.metricas();
    ctx.igual(m.get('checkout_total{result="accepted"}'), 1, 'Métrica: 1 aceito');
    ctx.igual(m.get('checkout_total{result="replayed"}'), 11, 'Métrica: 11 replays (1 + 10 simultâneos)');
    ctx.igual(m.get('checkout_total{result="idempotency_key_reused"}'), 1, 'Métrica: 1 chave reutilizada');
    ctx.igual(m.get('worker_processed_total{result="invoiced"}'), 1, 'Métrica: faturado uma vez só');
    ctx.anexarMetricas(m);
  },
};
