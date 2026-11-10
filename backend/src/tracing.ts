import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { ExpressInstrumentation } from '@opentelemetry/instrumentation-express';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { IORedisInstrumentation } from '@opentelemetry/instrumentation-ioredis';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from '@opentelemetry/semantic-conventions';
import { PrismaInstrumentation } from '@prisma/instrumentation';

// Imported first by main.ts and worker.main.ts so instrumentations patch http, express, ioredis
// and Prisma before those modules are loaded. Reads process.env directly because Nest config is
// not available yet. Does nothing unless OTEL_ENABLED is true.

let sdk: NodeSDK | undefined;

function readVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as {
      version?: string;
    };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

function tracesEndpoint(base: string | undefined): string | undefined {
  if (!base) {
    return undefined;
  }
  return base.endsWith('/v1/traces') ? base : `${base.replace(/\/$/, '')}/v1/traces`;
}

export function startTracing(serviceSuffix: string): void {
  const enabled = process.env.OTEL_ENABLED === 'true' || process.env.OTEL_ENABLED === '1';
  if (!enabled || sdk) {
    return;
  }
  const baseName = process.env.OTEL_SERVICE_NAME ?? 'whatsapp-communication-engine-backend';
  sdk = new NodeSDK({
    resource: resourceFromAttributes({
      [ATTR_SERVICE_NAME]: `${baseName}${serviceSuffix}`,
      [ATTR_SERVICE_VERSION]: readVersion(),
      'deployment.environment.name': process.env.NODE_ENV ?? 'development',
    }),
    traceExporter: new OTLPTraceExporter({
      url: tracesEndpoint(process.env.OTEL_EXPORTER_OTLP_ENDPOINT),
    }),
    instrumentations: [
      new HttpInstrumentation({
        ignoreIncomingRequestHook: (req) =>
          req.url?.startsWith('/health') === true || req.url?.startsWith('/metrics') === true,
      }),
      new ExpressInstrumentation(),
      new IORedisInstrumentation(),
      new PrismaInstrumentation(),
    ],
  });
  sdk.start();
}

// Flushes buffered spans. Called from the entrypoints' SIGTERM handling after the app closed.
export async function shutdownTracing(): Promise<void> {
  if (!sdk) {
    return;
  }
  const current = sdk;
  sdk = undefined;
  try {
    await current.shutdown();
  } catch (error) {
    console.error(`OpenTelemetry shutdown failed: ${String(error)}`);
  }
}

startTracing(process.argv.some((arg) => arg.includes('worker.main')) ? '-worker' : '');
