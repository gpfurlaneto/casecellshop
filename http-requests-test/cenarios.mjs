#!/usr/bin/env node
// Executa os cenários de ponta a ponta da CaseCellShop contra a API real.
//
//   node cenarios.mjs                  lista os cenários
//   node cenarios.mjs 08               executa um cenário (pelo número ou nome)
//   node cenarios.mjs 01 02 05         executa vários
//   node cenarios.mjs todos            executa todos
//   node cenarios.mjs limpar           remove o container do banco dos cenários
//
// Cada cenário: zera o banco, sobe a API no modo dele, executa o roteiro, confere os
// resultados (✅/❌) e encerra a API. Os logs da API ficam em um arquivo por cenário.

import { readdirSync } from 'node:fs';
import path from 'node:path';
import {
  CONTAINER_BANCO,
  MODOS,
  PASTA,
  PASTA_LOGS,
  PORTA_API,
  PORTA_BANCO,
  bancoLigado,
  encerrarTudo,
  ligarBanco,
  prepararBanco,
  prepararPastaLogs,
  removerBanco,
  zerarBanco,
} from './lib/ambiente.mjs';
import { cores as C, criarContexto, limparArquivo } from './lib/contexto.mjs';

const PASTA_CENARIOS = path.join(PASTA, 'cenarios');

async function carregarCenarios() {
  const arquivos = readdirSync(PASTA_CENARIOS).filter((f) => /^\d\d-.+\.mjs$/.test(f)).sort();
  return Promise.all(
    arquivos.map(async (arquivo) => ({
      id: arquivo.replace(/\.mjs$/, ''),
      ...(await import(path.join(PASTA_CENARIOS, arquivo))).default,
    })),
  );
}

function listar(cenarios) {
  console.log(C.negrito('Cenários\n'));
  for (const c of cenarios) console.log(`  ${c.id.padEnd(28)} ${c.titulo}  ${C.cinza(`(modo ${c.modo})`)}`);
  console.log(`
Uso:
  node cenarios.mjs 08              um cenário (número ou nome)
  node cenarios.mjs 01 02 05        vários
  node cenarios.mjs todos           todos (~2 min)
  node cenarios.mjs limpar          remove o container do banco dos cenários

Ambiente isolado: API na porta ${PORTA_API} e Postgres próprio no container ${CONTAINER_BANCO}
(porta ${PORTA_BANCO}). O banco de dev e a API da porta 3000 não são tocados.
Logs da API: ${PASTA_LOGS}/<cenário>.log`);
}

function escolher(cenarios, args) {
  if (args.includes('todos')) return cenarios;
  return args.map((arg) => {
    const c = cenarios.find((x) => x.id === arg || x.id.startsWith(`${arg.padStart(2, '0')}-`) || x.id.slice(3) === arg);
    if (!c) throw new Error(`Cenário não encontrado: ${arg}. Rode "node cenarios.mjs" para ver a lista.`);
    return c;
  });
}

async function executar(cenario) {
  const arquivoLog = path.join(PASTA_LOGS, `${cenario.id}.log`);
  limparArquivo(arquivoLog);
  console.log(`\n${C.negrito(`━━ ${cenario.id}: ${cenario.titulo}`)}`);
  console.log(C.cinza(`   Modo da API: ${cenario.modo} (${MODOS[cenario.modo].descricao})`));
  console.log(C.cinza(`   Logs da API: ${arquivoLog}\n`));

  if (!bancoLigado()) await ligarBanco();
  zerarBanco();
  const ctx = criarContexto(arquivoLog);
  const inicio = Date.now();
  let erro;
  try {
    ctx.passo('Zera o banco (pedidos, outbox e estoque do seed)');
    await ctx.subirApi(cenario.modo);
    await cenario.executar(ctx);
  } catch (err) {
    erro = err;
  } finally {
    await ctx.finalizar();
  }
  const { ok, total } = ctx.relatorio(erro);
  const segundos = ((Date.now() - inicio) / 1000).toFixed(1);
  const passou = ok === total && !erro;
  console.log(`\n  ${passou ? C.verde(`Resultado: ${ok}/${total} ✅`) : C.vermelho(`Resultado: ${ok}/${total} ❌`)}  ${C.cinza(`(${segundos} s)`)}`);
  return { id: cenario.id, passou, ok, total };
}

async function main() {
  const args = process.argv.slice(2);
  const cenarios = await carregarCenarios();

  if (args.length === 0) return listar(cenarios);
  if (args[0] === 'limpar') {
    console.log(removerBanco() ? `Container ${CONTAINER_BANCO} removido.` : 'Nada para remover.');
    return;
  }

  const escolhidos = escolher(cenarios, args);
  prepararPastaLogs();
  process.stdout.write(C.cinza(`Preparando o banco dos cenários (${CONTAINER_BANCO}, porta ${PORTA_BANCO})... `));
  await prepararBanco();
  console.log(C.cinza('ok'));

  const resultados = [];
  for (const c of escolhidos) resultados.push(await executar(c));

  if (resultados.length > 1) {
    console.log(`\n${C.negrito('━━ Resumo')}`);
    for (const r of resultados) console.log(`  ${r.passou ? C.verde('✅') : C.vermelho('❌')} ${r.id.padEnd(28)} ${r.ok}/${r.total}`);
  }
  process.exitCode = resultados.every((r) => r.passou) ? 0 : 1;
}

for (const sinal of ['SIGINT', 'SIGTERM']) {
  process.on(sinal, () => {
    encerrarTudo();
    console.log('\nInterrompido. API dos cenários encerrada.');
    process.exit(130);
  });
}

main().catch((err) => {
  encerrarTudo();
  console.error(C.vermelho(`\nErro: ${err.message}`));
  process.exit(1);
});
