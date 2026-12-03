import { InMemorySpanExporter, type ReadableSpan } from '@opentelemetry/sdk-trace-node';
import { initTracing } from '../src/shared/tracing.js';

/**
 * setupFile do Vitest: registra o provider (como o server.ts faz) com um exporter em memória,
 * sem imprimir no console. Assim o checkout grava um traceparent de verdade na outbox e os
 * testes conferem os spans. Cada arquivo de teste tem o próprio provider.
 */
export const spanExporter = new InMemorySpanExporter();
initTracing({ consoleExporter: false, exporters: [spanExporter] });

export function finishedSpans(name?: string): ReadableSpan[] {
  const spans = spanExporter.getFinishedSpans();
  return name === undefined ? spans : spans.filter((span) => span.name === name);
}

/** Único span terminado com este nome (falha se houver zero ou mais de um). */
export function onlySpan(name: string): ReadableSpan {
  const spans = finishedSpans(name);
  if (spans.length !== 1) throw new Error(`esperado 1 span "${name}", encontrados ${spans.length}`);
  return spans[0]!;
}

/** spanId do pai (API 2.x do SDK: parentSpanContext). */
export function parentSpanId(span: ReadableSpan): string | undefined {
  return span.parentSpanContext?.spanId;
}
