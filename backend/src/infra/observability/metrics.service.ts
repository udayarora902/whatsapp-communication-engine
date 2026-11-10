import { Injectable } from '@nestjs/common';
import { Counter, Gauge, Histogram } from 'prom-client';
import {
  counter,
  domainEventsCounter,
  gauge,
  histogram,
  metricsRegistry,
  recordHttpClientRequest,
  renderMetrics,
} from './metrics.registry';

// Injectable facade over the process wide registry so domain code can publish metrics
// without importing prom-client directly. Metric names must start with whatsapp_communication_engine_.
@Injectable()
export class MetricsService {
  readonly contentType = metricsRegistry.contentType;

  counter<L extends string>(name: string, help: string, labelNames: L[] = []): Counter<L> {
    return counter(name, help, labelNames);
  }

  gauge<L extends string>(name: string, help: string, labelNames: L[] = []): Gauge<L> {
    return gauge(name, help, labelNames);
  }

  histogram<L extends string>(
    name: string,
    help: string,
    labelNames: L[],
    buckets: number[],
  ): Histogram<L> {
    return histogram(name, help, labelNames, buckets);
  }

  // Domain counter helper, for example incrementDomainEvent('campaign.launched').
  incrementDomainEvent(event: string, outcome: 'success' | 'failure' = 'success', by = 1): void {
    domainEventsCounter().inc({ event, outcome }, by);
  }

  observeHttpClient(input: Parameters<typeof recordHttpClientRequest>[0]): void {
    recordHttpClientRequest(input);
  }

  render(): Promise<string> {
    return renderMetrics();
  }
}
