import { collectDefaultMetrics, Counter, Gauge, Histogram, Metric, Registry } from 'prom-client';

// One registry per process. Jest runs several Nest apps in one process, so every metric is
// created through getOrCreate and reused instead of being registered twice.
export const metricsRegistry = new Registry();

let defaultMetricsStarted = false;

export function ensureDefaultMetrics(): void {
  if (defaultMetricsStarted) {
    return;
  }
  defaultMetricsStarted = true;
  collectDefaultMetrics({ register: metricsRegistry, prefix: 'whatsapp_communication_engine_' });
}

function getOrCreate<T extends Metric>(name: string, create: () => T): T {
  const existing = metricsRegistry.getSingleMetric(name);
  return (existing as T | undefined) ?? create();
}

export function counter<L extends string>(name: string, help: string, labelNames: L[]): Counter<L> {
  return getOrCreate(
    name,
    () => new Counter<L>({ name, help, labelNames, registers: [metricsRegistry] }),
  );
}

export function gauge<L extends string>(name: string, help: string, labelNames: L[]): Gauge<L> {
  return getOrCreate(
    name,
    () => new Gauge<L>({ name, help, labelNames, registers: [metricsRegistry] }),
  );
}

export function histogram<L extends string>(
  name: string,
  help: string,
  labelNames: L[],
  buckets: number[],
): Histogram<L> {
  return getOrCreate(
    name,
    () => new Histogram<L>({ name, help, labelNames, buckets, registers: [metricsRegistry] }),
  );
}

const LATENCY_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30];

export const METRIC_NAMES = {
  HTTP_REQUESTS: 'whatsapp_communication_engine_http_request_duration_seconds',
  HTTP_CLIENT: 'whatsapp_communication_engine_http_client_request_duration_seconds',
  CIRCUIT_STATE: 'whatsapp_communication_engine_circuit_breaker_state',
  QUEUE_JOBS: 'whatsapp_communication_engine_queue_jobs',
  DOMAIN_EVENTS: 'whatsapp_communication_engine_domain_events_total',
} as const;

export function httpRequestHistogram(): Histogram<'method' | 'route' | 'status'> {
  return histogram(
    METRIC_NAMES.HTTP_REQUESTS,
    'Inbound HTTP request duration in seconds by method, route template and status code',
    ['method', 'route', 'status'],
    LATENCY_BUCKETS,
  );
}

export function httpClientHistogram(): Histogram<'method' | 'target' | 'outcome'> {
  return histogram(
    METRIC_NAMES.HTTP_CLIENT,
    'Outbound HTTP request duration in seconds by method, target host and outcome',
    ['method', 'target', 'outcome'],
    LATENCY_BUCKETS,
  );
}

export function circuitStateGauge(): Gauge<'breaker'> {
  return gauge(METRIC_NAMES.CIRCUIT_STATE, 'Circuit breaker state: 0 closed, 1 half open, 2 open', [
    'breaker',
  ]);
}

export function queueJobsGauge(): Gauge<'queue' | 'state'> {
  return gauge(
    METRIC_NAMES.QUEUE_JOBS,
    'BullMQ job counts by queue and state (waiting, active, delayed, failed)',
    ['queue', 'state'],
  );
}

export function domainEventsCounter(): Counter<'event' | 'outcome'> {
  return counter(METRIC_NAMES.DOMAIN_EVENTS, 'Business level event counter', ['event', 'outcome']);
}

// Outbound targets are labelled by host only for platform configured providers. Tenant supplied
// urls collapse into one label so customer webhook hosts cannot explode metric cardinality.
export function recordHttpClientRequest(input: {
  method: string;
  url: string;
  tenantTarget: boolean;
  status?: number;
  durationMs: number;
}): void {
  let target = 'tenant';
  if (!input.tenantTarget) {
    try {
      target = new URL(input.url).hostname;
    } catch {
      target = 'invalid';
    }
  }
  const outcome = input.status === undefined ? 'error' : `${Math.floor(input.status / 100)}xx`;
  httpClientHistogram().observe({ method: input.method, target, outcome }, input.durationMs / 1000);
}

export function renderMetrics(): Promise<string> {
  return metricsRegistry.metrics();
}
