import {
  context,
  propagation,
  ROOT_CONTEXT,
  SpanStatusCode,
  trace,
  type Context,
  type Span,
} from '@opentelemetry/api';
import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  ConsoleSpanExporter,
  NodeTracerProvider,
  SimpleSpanProcessor,
  type SpanExporter,
} from '@opentelemetry/sdk-trace-node';
import { ATTR_SERVICE_NAME } from '@opentelemetry/semantic-conventions';

export const SERVICE_NAME = 'casecellshop';

/**
 * Tracer da aplicação. Enquanto nenhum provider for registrado (initTracing), os spans são no-op
 * e nenhum traceparent é gerado.
 */
export const tracer = trace.getTracer(SERVICE_NAME);

export interface TracingOptions {
  /** Imprime cada span no console (ConsoleSpanExporter). */
  consoleExporter: boolean;
  /** Exporters extras (ex.: InMemorySpanExporter nos testes). */
  exporters?: SpanExporter[];
}

/**
 * Registra o provider global: contexto via AsyncLocalStorage e propagação W3C (traceparent).
 * Sem exporter, os spans continuam sendo criados (e o traceparent gravado na outbox), só não
 * são impressos.
 */
export function initTracing(options: TracingOptions): NodeTracerProvider {
  const exporters = [
    ...(options.consoleExporter ? [new ConsoleSpanExporter()] : []),
    ...(options.exporters ?? []),
  ];
  const provider = new NodeTracerProvider({
    resource: resourceFromAttributes({ [ATTR_SERVICE_NAME]: SERVICE_NAME }),
    spanProcessors: exporters.map((exporter) => new SimpleSpanProcessor(exporter)),
  });
  provider.register();
  return provider;
}

/** traceparent W3C do contexto informado (padrão: o ativo), ou null se não houver span válido. */
export function traceparentOf(ctx: Context = context.active()): string | null {
  const carrier: Record<string, string> = {};
  propagation.inject(ctx, carrier);
  return carrier.traceparent ?? null;
}

/** Contexto cujo span pai é o do traceparent (ex.: o lido da outbox). Sem valor, um trace novo. */
export function contextFromTraceparent(traceparent: string | null | undefined): Context {
  if (!traceparent) return ROOT_CONTEXT;
  return propagation.extract(ROOT_CONTEXT, { traceparent });
}

/** Marca o span como erro, com o código (ex.: ERP_TIMEOUT) num atributo e na mensagem. */
export function markSpanError(span: Span, code: string, message: string): void {
  span.setAttribute('error.code', code);
  span.setStatus({ code: SpanStatusCode.ERROR, message: `${code}: ${message}` });
}

/** Erro inesperado (exceção): registra a exceção e marca o span como erro. */
export function recordSpanException(span: Span, err: unknown): void {
  const error = err instanceof Error ? err : new Error(String(err));
  span.recordException(error);
  span.setStatus({ code: SpanStatusCode.ERROR, message: error.message });
}
