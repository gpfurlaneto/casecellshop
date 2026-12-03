import {
  context,
  propagation,
  SpanKind,
  SpanStatusCode,
  trace,
  type Context,
  type Span,
} from '@opentelemetry/api';
import {
  ATTR_HTTP_REQUEST_METHOD,
  ATTR_HTTP_RESPONSE_STATUS_CODE,
  ATTR_HTTP_ROUTE,
  ATTR_URL_PATH,
} from '@opentelemetry/semantic-conventions';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Metrics } from './metrics.js';
import { recordSpanException, tracer } from './tracing.js';

declare module 'fastify' {
  interface FastifyRequest {
    /** Span HTTP do request (criado no onRequest, encerrado no onResponse). */
    otelSpan?: Span;
    otelContext?: Context;
  }
}

export const METRICS_ROUTE = '/metrics';
/** Rota sem match (404): valor fixo, para não criar uma série por URL. */
export const UNMATCHED_ROUTE = 'unmatched';

/** Template da rota (ex.: /orders/:orderId/status) ou "unmatched". */
export function routeOf(request: FastifyRequest): string {
  return request.routeOptions.url ?? UNMATCHED_ROUTE;
}

/** /metrics e /docs* não geram span nem entram no histograma (scrape e Swagger UI). */
function isTelemetryExcluded(route: string): boolean {
  return route === METRICS_ROUTE || route === '/docs' || route.startsWith('/docs/');
}

/**
 * Observabilidade de cada request, feita com hooks (sem instrumentação automática):
 * - span HTTP (SERVER), filho do header traceparent quando o cliente envia um;
 * - o span fica ativo durante os hooks e o handler, para os spans manuais virarem filhos dele;
 * - traceId no logger do request (todos os logs do request o levam);
 * - histograma http_request_duration_seconds;
 * - um único log por request (event: http.request), no lugar dos logs automáticos do Fastify.
 */
export function registerHttpObservability(app: FastifyInstance, metrics: Metrics): void {
  app.addHook('onRequest', (request, _reply, done) => {
    const route = routeOf(request);
    if (isTelemetryExcluded(route)) return done();

    const parent = propagation.extract(context.active(), request.headers);
    const span = tracer.startSpan(
      route === UNMATCHED_ROUTE ? request.method : `${request.method} ${route}`,
      {
        kind: SpanKind.SERVER,
        attributes: {
          [ATTR_HTTP_REQUEST_METHOD]: request.method,
          [ATTR_URL_PATH]: request.url.split('?')[0],
          ...(route === UNMATCHED_ROUTE ? {} : { [ATTR_HTTP_ROUTE]: route }),
        },
      },
      parent,
    );
    request.otelSpan = span;
    request.otelContext = trace.setSpan(parent, span);
    request.log = request.log.child({ traceId: span.spanContext().traceId });
    context.with(request.otelContext, done);
  });

  // O body é lido fora do contexto do onRequest: o contexto é reativado logo antes do handler.
  app.addHook('preHandler', (request, _reply, done) => {
    if (!request.otelContext) return done();
    context.with(request.otelContext, done);
  });

  app.addHook('onError', async (request, _reply, err) => {
    // 4xx (validação, recusas de negócio) não é erro do servidor.
    const statusCode = (err as { statusCode?: number }).statusCode;
    if (request.otelSpan && (statusCode === undefined || statusCode >= 500)) {
      recordSpanException(request.otelSpan, err);
    }
  });

  app.addHook('onResponse', async (request, reply) => {
    const route = routeOf(request);
    const statusCode = reply.statusCode;
    const durationSeconds = reply.elapsedTime / 1000;

    const span = request.otelSpan;
    if (span) {
      span.setAttribute(ATTR_HTTP_RESPONSE_STATUS_CODE, statusCode);
      if (statusCode >= 500) span.setStatus({ code: SpanStatusCode.ERROR });
      span.end();
    }

    if (!isTelemetryExcluded(route)) {
      metrics.httpRequestDuration.observe(
        { method: request.method, route, status_code: String(statusCode) },
        durationSeconds,
      );
    }

    const level = route === METRICS_ROUTE ? 'debug' : 'info';
    request.log[level](
      {
        event: 'http.request',
        method: request.method,
        route,
        path: request.url.split('?')[0],
        statusCode,
        durationMs: Math.round(reply.elapsedTime * 100) / 100,
      },
      'request concluído',
    );
  });
}
