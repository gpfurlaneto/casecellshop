// Requests recusadas: cada uma devolve o status e o código certos, no formato único de erro,
// e nada é gravado (nem pedido, nem outbox, nem baixa de estoque).
export default {
  titulo: 'Recusas e erros (409, 422, 400, 404)',
  modo: 'normal',
  async executar(ctx) {
    const estoqueAntes = ctx.sqlNumero('SELECT sum(available) FROM stock');
    const semChave = (body) => ctx.http('POST', '/checkout', { body });

    const casos = [
      ['Sem estoque (quantidade 100000)', 409, 'OUT_OF_STOCK', () => ctx.checkout([{ productId: 1, quantity: 100000 }])],
      ['Produto inexistente', 422, 'PRODUCT_NOT_FOUND', () => ctx.checkout([{ productId: 999999, quantity: 1 }])],
      ['Sem Idempotency-Key', 400, 'IDEMPOTENCY_KEY_REQUIRED', () => semChave({ items: [{ productId: 1, quantity: 1 }] })],
      ['Lista de itens vazia', 400, 'VALIDATION_ERROR', () => ctx.checkout([])],
      ['productId repetido no pedido', 400, 'VALIDATION_ERROR', () => ctx.checkout([{ productId: 1, quantity: 1 }, { productId: 1, quantity: 2 }])],
      ['Rota inexistente', 404, 'NOT_FOUND', () => ctx.http('GET', '/rota-que-nao-existe')],
      ['Pedido inexistente', 404, 'ORDER_NOT_FOUND', () => ctx.http('GET', '/orders/999999/status')],
    ];
    for (const [nome, status, codigo, enviar] of casos) {
      ctx.passo(nome);
      const r = await enviar();
      ctx.igual([r.status, r.body.error?.code], [status, codigo], `${nome}: ${status} ${codigo}`);
      ctx.verificar(typeof r.body.error?.message === 'string' && r.body.correlationId, `${nome}: corpo no formato único (code, message, correlationId)`);
    }

    ctx.igual(ctx.sqlNumero('SELECT count(*) FROM orders'), 0, 'Banco: nenhum pedido gravado');
    ctx.igual(ctx.sqlNumero('SELECT count(*) FROM outbox'), 0, 'Outbox: nenhum evento gravado');
    ctx.igual(ctx.sqlNumero('SELECT sum(available) FROM stock'), estoqueAntes, 'Estoque: nada foi baixado');

    const m = await ctx.metricas();
    ctx.igual(m.get('checkout_total{result="out_of_stock"}'), 1, 'Métrica: 1 sem estoque');
    ctx.igual(m.get('checkout_total{result="product_not_found"}'), 1, 'Métrica: 1 produto inexistente');
    ctx.igual(m.get('checkout_total{result="invalid"}'), 3, 'Métrica: 3 inválidos');
    ctx.igual(
      m.get('http_request_duration_seconds_count{method="GET",route="unmatched",status_code="404"}'),
      1,
      'Métrica HTTP: a rota inexistente aparece como "unmatched"',
    );
    ctx.anexarMetricas(m);
  },
};
