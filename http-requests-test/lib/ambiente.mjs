// Ambiente isolado dos cenários: um Postgres próprio (container separado, porta 5433)
// e a API iniciada na porta 3100. O banco de dev, o de teste e a API da porta 3000
// não são tocados.

import { execFileSync, spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

export const PASTA = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const PROJETO = path.dirname(PASTA);
export const PORTA_API = Number(process.env.CENARIOS_PORTA_API ?? 3100);
export const PORTA_BANCO = Number(process.env.CENARIOS_PORTA_BANCO ?? 5433);
export const API = `http://localhost:${PORTA_API}`;
export const PASTA_LOGS = process.env.CENARIOS_LOGS ?? '/tmp/casecellshop-cenarios';
export const CONTAINER_BANCO = 'casecellshop-cenarios-db';
const DATABASE_URL = `postgres://casecellshop:casecellshop@localhost:${PORTA_BANCO}/casecellshop`;
const TSX = path.join(PROJETO, 'node_modules', '.bin', 'tsx');

/** Modos da API: só mudam o ERP fake, o retry e o cache. */
export const MODOS = {
  normal: {
    descricao: 'ERP funcionando, responde em 0,5 s',
    env: { ERP_FAILURE_RATE: '0', ERP_MIN_LATENCY_MS: '500', ERP_MAX_LATENCY_MS: '500' },
  },
  'erp-falhando': {
    descricao: 'ERP sempre falha; retry a cada 1 s',
    env: { ERP_FAILURE_RATE: '1', ERP_MIN_LATENCY_MS: '100', ERP_MAX_LATENCY_MS: '200' },
  },
  'erp-lento': {
    descricao: 'ERP leva 2,5–3 s e o timeout é 2 s; retry a cada 1 s',
    env: { ERP_FAILURE_RATE: '0', ERP_MIN_LATENCY_MS: '2500', ERP_MAX_LATENCY_MS: '3000' },
  },
  'erp-demorado': {
    descricao: 'ERP funcionando, mas leva 3 s (timeout de 10 s)',
    env: {
      ERP_FAILURE_RATE: '0',
      ERP_MIN_LATENCY_MS: '3000',
      ERP_MAX_LATENCY_MS: '3000',
      ERP_TIMEOUT_MS: '10000',
    },
  },
  'cache-curto': {
    descricao: 'ERP funcionando; cache do catálogo de 1 s',
    env: {
      ERP_FAILURE_RATE: '0',
      ERP_MIN_LATENCY_MS: '500',
      ERP_MAX_LATENCY_MS: '500',
      CATALOG_CACHE_TTL_MS: '1000',
    },
  },
};

// ---------------------------------------------------------------------------
// Banco
// ---------------------------------------------------------------------------

function docker(args, input) {
  return execFileSync('docker', args, {
    encoding: 'utf8',
    input,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

/** Executa SQL no banco dos cenários e devolve as linhas (colunas separadas por "|"). */
export function sql(consulta) {
  const saida = docker(
    ['exec', '-i', CONTAINER_BANCO, 'psql', '-U', 'casecellshop', '-d', 'casecellshop', '-qAt', '-F', '|', '-v', 'ON_ERROR_STOP=1', '-c', consulta],
  ).trim();
  return saida ? saida.split('\n').map((linha) => linha.split('|')) : [];
}

/** Primeira coluna da primeira linha, como número. */
export function sqlNumero(consulta) {
  return Number(sql(consulta)[0]?.[0]);
}

async function esperarBancoPronto() {
  for (let i = 0; i < 60; i++) {
    try {
      docker(['exec', CONTAINER_BANCO, 'psql', '-h', '127.0.0.1', '-U', 'casecellshop', '-d', 'casecellshop', '-qAtc', 'SELECT 1']);
      return;
    } catch {
      await sleep(500);
    }
  }
  throw new Error(`O Postgres dos cenários (${CONTAINER_BANCO}) não ficou pronto em 30 s`);
}

/** Cria (na primeira vez) ou liga o container do banco e aplica as migrações do projeto. */
export async function prepararBanco() {
  let status;
  try {
    status = docker(['ps', '-a', '--filter', `name=^${CONTAINER_BANCO}$`, '--format', '{{.Status}}']).trim();
  } catch {
    throw new Error('Docker não está respondendo. Abra o Docker e tente de novo.');
  }
  if (!status) {
    docker([
      'run', '-d', '--name', CONTAINER_BANCO, '-p', `${PORTA_BANCO}:5432`,
      '-e', 'POSTGRES_USER=casecellshop', '-e', 'POSTGRES_PASSWORD=casecellshop', '-e', 'POSTGRES_DB=casecellshop',
      'postgres:16-alpine',
    ]);
  } else if (!status.startsWith('Up')) {
    docker(['start', CONTAINER_BANCO]);
  }
  await esperarBancoPronto();
  execFileSync(TSX, ['scripts/migrate.ts'], {
    cwd: PROJETO,
    env: { ...process.env, DATABASE_URL },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/** Apaga pedidos e outbox e restaura produtos e estoque (seed do projeto). Os ids voltam a 1. */
export function zerarBanco() {
  sql('TRUNCATE orders, order_items, outbox RESTART IDENTITY CASCADE');
  docker(
    ['exec', '-i', CONTAINER_BANCO, 'psql', '-U', 'casecellshop', '-d', 'casecellshop', '-q', '-v', 'ON_ERROR_STOP=1'],
    readFileSync(path.join(PROJETO, 'db', 'seed.sql'), 'utf8'),
  );
}

export function pararBanco() {
  docker(['stop', '-t', '2', CONTAINER_BANCO]);
}

export async function ligarBanco() {
  docker(['start', CONTAINER_BANCO]);
  await esperarBancoPronto();
}

export function bancoLigado() {
  return docker(['ps', '--filter', `name=^${CONTAINER_BANCO}$`, '--format', '{{.Status}}']).trim().startsWith('Up');
}

export function removerBanco() {
  try {
    docker(['rm', '-f', CONTAINER_BANCO]);
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------

/**
 * Sobe a API do projeto (src/server.ts, sem "tsx watch") com as variáveis do modo.
 * A saída vai direto para o arquivo de log, sem pipe, para não perder as últimas linhas
 * no shutdown. O processo roda num grupo próprio, para receber SIGINT/SIGKILL como num Ctrl+C.
 */
export async function subirApi(nomeModo, arquivoLog) {
  const modo = MODOS[nomeModo];
  if (!modo) throw new Error(`Modo desconhecido: ${nomeModo}`);
  try {
    await fetch(`${API}/products`, { signal: AbortSignal.timeout(500) });
    throw new Error(`Já existe algo respondendo em ${API}. Pare esse processo e rode de novo.`);
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Já existe')) throw err;
  }

  if (!existsSync(TSX)) throw new Error(`tsx não encontrado em ${TSX}. Rode "npm ci" dentro de casecellshop/.`);

  const inicio = existsSync(arquivoLog) ? statSync(arquivoLog).size : 0;
  const fd = openSync(arquivoLog, 'a');
  const filho = spawn(TSX, ['src/server.ts'], {
    cwd: PROJETO,
    detached: true,
    stdio: ['ignore', fd, fd],
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      PORT: String(PORTA_API),
      HOST: '127.0.0.1',
      DATABASE_URL,
      LOG_LEVEL: 'info',
      TRACING_CONSOLE_EXPORTER: 'true',
      WORKER_RETRY_DELAY_MS: '1000',
      ...modo.env,
    },
  });
  closeSync(fd);

  const api = {
    modo: nomeModo,
    descricao: modo.descricao,
    pid: filho.pid,
    saida: new Promise((resolve) => filho.on('exit', (code, signal) => resolve({ code, signal }))),
    encerrada: false,
  };
  api.saida.then(() => (api.encerrada = true));
  apisAbertas.add(api);

  for (let i = 0; i < 100; i++) {
    if (api.encerrada) throw new Error(`A API encerrou ao subir. Veja ${arquivoLog}`);
    const novo = readFileSync(arquivoLog, 'utf8').slice(inicio);
    if (novo.includes('"event":"server.started"')) return api;
    await sleep(200);
  }
  throw new Error(`A API não subiu em 20 s. Veja ${arquivoLog}`);
}

/** Envia um sinal ao grupo do processo (SIGINT = Ctrl+C, SIGKILL = kill -9) e espera ele sair. */
export async function encerrarApi(api, sinal = 'SIGINT', limiteMs = 15000) {
  if (api.encerrada) return api.saida;
  try {
    process.kill(-api.pid, sinal);
  } catch {
    // o processo já saiu
  }
  const resultado = await Promise.race([api.saida, sleep(limiteMs).then(() => null)]);
  if (!resultado) {
    process.kill(-api.pid, 'SIGKILL');
    await api.saida;
    throw new Error(`A API não encerrou em ${limiteMs / 1000} s depois do ${sinal}`);
  }
  apisAbertas.delete(api);
  return resultado;
}

const apisAbertas = new Set();

/** Garante que nenhuma API fique rodando se o executor for interrompido. */
export function encerrarTudo() {
  for (const api of apisAbertas) {
    try {
      process.kill(-api.pid, 'SIGKILL');
    } catch {
      // já saiu
    }
  }
  apisAbertas.clear();
}

export function prepararPastaLogs() {
  mkdirSync(PASTA_LOGS, { recursive: true });
}
