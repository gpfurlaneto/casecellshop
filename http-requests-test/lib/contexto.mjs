// O que cada cenário usa: requests, esperas, verificações, logs e métricas.
// Também monta o relatório impresso no fim de cada cenário.

import { readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  API,
  encerrarApi,
  ligarBanco,
  pararBanco,
  sql,
  sqlNumero,
  subirApi,
} from './ambiente.mjs';

const C = {
  verde: (t) => `\x1b[32m${t}\x1b[0m`,
  vermelho: (t) => `\x1b[31m${t}\x1b[0m`,
  cinza: (t) => `\x1b[90m${t}\x1b[0m`,
  negrito: (t) => `\x1b[1m${t}\x1b[0m`,
};
export const cores = C;

// ---------------------------------------------------------------------------
// Logs
// ---------------------------------------------------------------------------

/** Lê as linhas de log (JSON) do arquivo. Spans e linhas sem "event" ficam de fora. */
export function lerLogs(arquivo) {
  return readFileSync(arquivo, 'utf8')
    .split('\n')
    .filter((linha) => linha.startsWith('{"'))
    .map((linha) => {
      try {
        return JSON.parse(linha);
      } catch {
        return null;
      }
    })
    .filter((log) => log && log.event);
}

/** Uma linha legível por log: hora, nível, evento e os campos que importam. */
export function formatarLog(log) {
  const hora = new Date(log.timestamp).toLocaleTimeString('pt-BR', { hour12: false });
  const extra = [];
  if (log.attempt) extra.push(`tentativa ${log.attempt}`);
  if (log.errorCode) extra.push(log.errorCode);
  if (log.invoiceId) extra.push(`nota ${log.invoiceId}`);
  if (log.reason) extra.push(log.reason);
  if (log.event === 'http.request') extra.push(`${log.method} ${log.path} → ${log.statusCode}`);
  if (log.err) extra.push(String(log.err.message ?? log.err).slice(0, 70));
  if (log.signal) extra.push(log.signal);
  const pedido = log.orderId ? `pedido ${log.orderId}  ` : '';
  return `  ${C.cinza(hora)}  ${String(log.level).padEnd(6)}${log.event.padEnd(33)}${pedido}${extra.join('   ')}`;
}

/** Logs de um pedido: os que têm o orderId e os do mesmo request (mesmo correlationId). */
export function logsDoPedido(logs, orderId) {
  const ids = new Set(logs.filter((l) => l.orderId === orderId).map((l) => l.correlationId));
  return logs.filter((l) => l.orderId === orderId || (l.correlationId && ids.has(l.correlationId) && l.event === 'http.request'));
}

/** Spans impressos pelo ConsoleSpanExporter, resumidos em { nome, id, pai, traceId }. */
export function lerSpans(arquivo) {
  const spans = [];
  let atual = null;
  for (const linha of readFileSync(arquivo, 'utf8').split('\n')) {
    let m;
    if ((m = linha.match(/^ {2}traceId: '([0-9a-f]+)'/))) atual = { traceId: m[1], pai: null };
    else if (atual && (m = linha.match(/^ {4}spanId: '([0-9a-f]+)'/))) atual.pai = m[1];
    else if (atual && (m = linha.match(/^ {2}name: '(.+)',?$/))) atual.nome = m[1];
    else if (atual && (m = linha.match(/^ {2}id: '([0-9a-f]+)'/))) {
      atual.id = m[1];
      spans.push(atual);
      atual = null;
    }
  }
  return spans;
}

// ---------------------------------------------------------------------------
// Métricas
// ---------------------------------------------------------------------------

const NOMES_METRICAS = [
  ['products_cache_total{result="hit"}', 'catálogo: cache hit'],
  ['products_cache_total{result="miss"}', 'catálogo: cache miss'],
  ['products_cache_total{result="stale"}', 'catálogo: stale (banco fora)'],
  ['checkout_total{result="accepted"}', 'checkout: aceitos'],
  ['checkout_total{result="replayed"}', 'checkout: replay (mesma chave)'],
  ['checkout_total{result="idempotency_key_reused"}', 'checkout: chave reutilizada (422)'],
  ['checkout_total{result="out_of_stock"}', 'checkout: sem estoque (409)'],
  ['checkout_total{result="product_not_found"}', 'checkout: produto inexistente (422)'],
  ['checkout_total{result="invalid"}', 'checkout: inválidos (400)'],
  ['checkout_total{result="error"}', 'checkout: erro (500)'],
  ['worker_processed_total{result="invoiced"}', 'worker: faturados'],
  ['worker_processed_total{result="retried"}', 'worker: retries agendados'],
  ['worker_processed_total{result="dlq"}', 'worker: enviados para a DLQ'],
  ['worker_processed_total{result="skipped"}', 'worker: já faturados (ignorados)'],
  ['erp_call_duration_seconds_count{result="success"}', 'ERP: chamadas com sucesso'],
  ['erp_call_duration_seconds_count{result="error"}', 'ERP: chamadas com erro'],
  ['erp_call_duration_seconds_count{result="timeout"}', 'ERP: chamadas com timeout'],
  ['outbox_events{status="PENDENTE"}', 'outbox: pendentes (agora)'],
  ['outbox_events{status="DLQ"}', 'outbox: na DLQ (agora)'],
];

/** Lê o /metrics e devolve um mapa "nome{labels}" → valor. */
export async function lerMetricas() {
  const texto = await (await fetch(`${API}/metrics`)).text();
  const mapa = new Map();
  for (const linha of texto.split('\n')) {
    if (!linha || linha.startsWith('#')) continue;
    const i = linha.lastIndexOf(' ');
    mapa.set(linha.slice(0, i), Number(linha.slice(i + 1)));
  }
  return mapa;
}

function formatarMetricas(mapa) {
  const linhas = [];
  for (const [chave, nome] of NOMES_METRICAS) {
    const valor = mapa.get(chave) ?? 0;
    if (valor !== 0) linhas.push(`  ${String(valor).padStart(4)}  ${nome}`);
  }
  for (const [chave, valor] of mapa) {
    const m = chave.match(/^http_request_duration_seconds_count\{method="(\w+)",route="([^"]+)",status_code="(\d+)"\}$/);
    if (m && valor) linhas.push(`  ${String(valor).padStart(4)}  HTTP ${m[1]} ${m[2]} → ${m[3]}`);
  }
  return linhas.length ? linhas : ['  (nenhuma diferente de zero)'];
}

// ---------------------------------------------------------------------------
// Contexto do cenário
// ---------------------------------------------------------------------------

export function criarContexto(arquivoLog) {
  const verificacoes = [];
  const anexos = [];
  let numeroPasso = 0;
  let api = null;

  const ctx = {
    arquivoLog,

    /** Imprime um passo do roteiro. */
    passo(texto) {
      console.log(`  ${++numeroPasso}. ${texto}`);
    },

    /** Registra uma verificação (impressa no fim, com ✅ ou ❌). */
    verificar(ok, texto, detalhe) {
      verificacoes.push({ ok: Boolean(ok), texto, detalhe });
    },

    /** Compara um valor com o esperado e registra a verificação. */
    igual(obtido, esperado, texto) {
      const ok = JSON.stringify(obtido) === JSON.stringify(esperado);
      ctx.verificar(ok, texto, ok ? undefined : `esperado ${JSON.stringify(esperado)}, veio ${JSON.stringify(obtido)}`);
    },

    /** Guarda um bloco para o relatório (ex.: logs do pedido, métricas). */
    anexar(titulo, linhas) {
      anexos.push({ titulo, linhas });
    },

    // --- API -----------------------------------------------------------------

    async subirApi(modo) {
      api = await subirApi(modo, arquivoLog);
      ctx.passo(`Sobe a API (${api.descricao})`);
      return api;
    },

    /** Ctrl+C (SIGINT) ou kill -9 (SIGKILL). */
    async encerrarApi(sinal = 'SIGINT') {
      if (!api) return null;
      const resultado = await encerrarApi(api, sinal);
      api = null;
      return resultado;
    },

    async http(metodo, caminho, { body, headers = {} } = {}) {
      const resposta = await fetch(`${API}${caminho}`, {
        method: metodo,
        headers: body === undefined ? headers : { 'content-type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const texto = await resposta.text();
      let json;
      try {
        json = JSON.parse(texto);
      } catch {
        json = undefined;
      }
      return { status: resposta.status, headers: resposta.headers, body: json ?? texto };
    },

    /** POST /checkout com uma Idempotency-Key nova (ou a informada). */
    async checkout(itens, { chave = crypto.randomUUID(), headers = {} } = {}) {
      return ctx.http('POST', '/checkout', {
        body: { items: itens },
        headers: { 'idempotency-key': chave, ...headers },
      });
    },

    /** Checkout que precisa ser aceito: para o cenário na hora se não vier 202. Devolve o body. */
    async checkoutAceito(itens, opcoes) {
      const r = await ctx.checkout(itens, opcoes);
      if (r.status !== 202) {
        throw new Error(`o checkout deveria ser aceito, mas veio ${r.status} ${r.body?.error?.code ?? ''}`);
      }
      return r.body;
    },

    async statusDoPedido(orderId) {
      return (await ctx.http('GET', `/orders/${orderId}/status`)).body;
    },

    // --- Esperas -------------------------------------------------------------

    /** Repete fn até ela devolver algo "verdadeiro", ou falha depois de limiteMs. */
    async esperarAte(descricao, fn, limiteMs = 20000) {
      const inicio = Date.now();
      while (Date.now() - inicio < limiteMs) {
        const valor = await fn();
        if (valor) {
          ctx.passo(`${descricao}: ok em ${((Date.now() - inicio) / 1000).toFixed(1)} s`);
          return valor;
        }
        await sleep(250);
      }
      throw new Error(`Tempo esgotado (${limiteMs / 1000} s) esperando: ${descricao}`);
    },

    async esperarStatus(orderId, status, limiteMs) {
      return ctx.esperarAte(
        `Espera o pedido ${orderId} chegar a ${status}`,
        async () => {
          const s = await ctx.statusDoPedido(orderId);
          return s.status === status ? s : null;
        },
        limiteMs,
      );
    },

    async esperarLog(descricao, filtro, limiteMs) {
      return ctx.esperarAte(descricao, () => ctx.logs().find(filtro), limiteMs);
    },

    aguardar(ms, motivo) {
      ctx.passo(`Aguarda ${(ms / 1000).toFixed(1)} s (${motivo})`);
      return sleep(ms);
    },

    // --- Logs, métricas e banco ----------------------------------------------

    logs: () => lerLogs(arquivoLog),
    spans: () => lerSpans(arquivoLog),
    metricas: lerMetricas,
    sql,
    sqlNumero,

    async pararBanco() {
      pararBanco();
      ctx.passo('Para o Postgres (docker stop)');
    },

    async ligarBanco() {
      await ligarBanco();
      ctx.passo('Liga o Postgres de novo (docker start)');
    },

    /** Anexa ao relatório os logs de um pedido. */
    anexarLogsDoPedido(orderId) {
      ctx.anexar(`Logs do pedido ${orderId}`, logsDoPedido(ctx.logs(), orderId).map(formatarLog));
    },

    /** Anexa ao relatório os logs de alguns eventos. */
    anexarLogsDosEventos(titulo, eventos, maximo = 12) {
      const linhas = ctx.logs().filter((l) => eventos.includes(l.event)).map(formatarLog);
      ctx.anexar(titulo, linhas.length > maximo ? [...linhas.slice(0, maximo), C.cinza(`  … mais ${linhas.length - maximo}`)] : linhas);
    },

    /** Anexa ao relatório as métricas diferentes de zero. */
    anexarMetricas(mapa, titulo = 'Métricas (diferentes de zero)') {
      ctx.anexar(titulo, formatarMetricas(mapa));
    },

    /** Encerra a API que ficou aberta (fim do cenário ou erro). */
    async finalizar() {
      if (api) await encerrarApi(api, 'SIGINT').catch(() => {});
      api = null;
    },

    /** Imprime verificações e anexos. Devolve { ok, total }. */
    relatorio(erro) {
      if (erro) verificacoes.push({ ok: false, texto: `O cenário parou com erro: ${erro.message}` });
      console.log(`\n  ${C.negrito('Verificações')}`);
      for (const v of verificacoes) {
        console.log(`  ${v.ok ? C.verde('✅') : C.vermelho('❌')} ${v.texto}${v.detalhe ? C.vermelho(`  (${v.detalhe})`) : ''}`);
      }
      for (const a of anexos) {
        console.log(`\n  ${C.negrito(a.titulo)}`);
        for (const linha of a.linhas.length ? a.linhas : ['  (nenhum)']) console.log(linha);
      }
      const ok = verificacoes.filter((v) => v.ok).length;
      return { ok, total: verificacoes.length };
    },
  };
  return ctx;
}

export function limparArquivo(arquivo) {
  writeFileSync(arquivo, '');
}
