// Trace distribuído: o traceparent enviado pelo cliente segue do request HTTP até o worker
// e a chamada ao ERP (passando pela outbox), e o traceId aparece nos logs.
const TRACE_ID = 'cafe0000000000000000000000000001';
const SPAN_CLIENTE = '0000000000000001';

export default {
  titulo: 'Trace do checkout até o ERP',
  modo: 'normal',
  async executar(ctx) {
    ctx.passo(`POST /checkout com traceparent 00-${TRACE_ID}-${SPAN_CLIENTE}-01`);
    const { orderId } = await ctx.checkoutAceito([{ productId: 6, quantity: 1 }], {
      headers: { traceparent: `00-${TRACE_ID}-${SPAN_CLIENTE}-01` },
    });
    await ctx.esperarStatus(orderId, 'FATURADO', 10000);
    const spans = await ctx.esperarAte(
      'Espera os spans do worker serem impressos',
      () => {
        const s = ctx.spans().filter((x) => x.traceId === TRACE_ID);
        return s.some((x) => x.nome === 'erp.invoice') ? s : null;
      },
      5000,
    );

    const porNome = Object.fromEntries(spans.map((s) => [s.nome, s]));
    const pai = (filho, esperado, texto) =>
      ctx.igual(porNome[filho]?.pai, esperado, `Span ${filho}: filho de ${texto}`);
    pai('POST /checkout', SPAN_CLIENTE, 'o span do cliente (traceparent)');
    pai('checkout.create', porNome['POST /checkout']?.id, 'POST /checkout');
    pai('checkout.reserve_stock', porNome['checkout.create']?.id, 'checkout.create');
    pai('worker.process', porNome['checkout.create']?.id, 'checkout.create (contexto salvo na outbox)');
    pai('erp.invoice', porNome['worker.process']?.id, 'worker.process');

    const eventos = ctx.logs().filter((l) => l.traceId === TRACE_ID).map((l) => l.event);
    for (const evento of ['checkout.accepted', 'http.request', 'worker.invoiced']) {
      ctx.verificar(eventos.includes(evento), `Log ${evento} com traceId ${TRACE_ID}`);
    }

    ctx.anexar(
      'Spans do trace',
      ['POST /checkout', 'checkout.create', 'checkout.reserve_stock', 'worker.process', 'erp.invoice']
        .filter((n) => porNome[n])
        .map((n) => `  ${n.padEnd(24)} id=${porNome[n].id}  pai=${porNome[n].pai}`),
    );
    ctx.anexarLogsDoPedido(orderId);
  },
};
