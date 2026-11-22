/**
 * OpenTelemetry bootstrap, loaded before the application with `node --import ./dist/observability/otel.js`.
 * Configuration comes from the standard `OTEL_*` variables (service name, OTLP endpoint and protocol, sampler,
 * resource attributes). `OTEL_SDK_DISABLED=true` turns it off. A missing collector never stops the service: the
 * OTLP exporters only report export failures through the OpenTelemetry diagnostic logger.
 */
import { register } from 'node:module';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-grpc';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-grpc';
import { GraphQLInstrumentation } from '@opentelemetry/instrumentation-graphql';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg';
import { UndiciInstrumentation } from '@opentelemetry/instrumentation-undici';
import { PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
import { NodeSDK } from '@opentelemetry/sdk-node';

let sdk: NodeSDK | null = null;

if (process.env.OTEL_SDK_DISABLED !== 'true') {
  try {
    // ESM instrumentation (graphql, pg imported from ES modules) needs the import-in-the-middle loader hook.
    register('@opentelemetry/instrumentation/hook.mjs', import.meta.url);
    sdk = new NodeSDK({
      traceExporter: new OTLPTraceExporter(),
      metricReaders: [
        new PeriodicExportingMetricReader({
          exporter: new OTLPMetricExporter(),
          exportIntervalMillis: Number(process.env.OTEL_METRIC_EXPORT_INTERVAL ?? 60_000),
        }),
      ],
      instrumentations: [
        new HttpInstrumentation({
          ignoreIncomingRequestHook: (request) => request.url?.startsWith('/health') ?? false,
        }),
        new UndiciInstrumentation(),
        new PgInstrumentation(),
        new GraphQLInstrumentation({ mergeItems: true, ignoreTrivialResolveSpans: true }),
      ],
    });
    sdk.start();
  } catch (error) {
    process.stderr.write(
      `${JSON.stringify({
        timestamp: new Date().toISOString(),
        level: 'warn',
        service: process.env.OTEL_SERVICE_NAME ?? 'clinical-dashboard',
        message: 'OpenTelemetry disabled: SDK start failed',
        err: String(error),
      })}\n`,
    );
    sdk = null;
  }
}

/** Flushes and stops telemetry (graceful shutdown). */
export async function shutdownTelemetry(): Promise<void> {
  await sdk?.shutdown().catch(() => undefined);
}
