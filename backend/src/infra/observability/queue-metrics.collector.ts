import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpAdapterHost } from '@nestjs/core';
import { queueJobsGauge } from './metrics.registry';
import { QUEUE_STATES, QueueInspector } from './queue-inspector.service';

export const QUEUE_METRICS_INTERVAL_MS = 15000;

// Queue depth is global state in Redis, so only the process that serves /metrics (the API)
// polls it. Workers would otherwise report the same numbers once per replica.
@Injectable()
export class QueueMetricsCollector implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(QueueMetricsCollector.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly config: ConfigService,
    private readonly inspector: QueueInspector,
    @Optional() private readonly adapterHost?: HttpAdapterHost,
  ) {}

  onApplicationBootstrap(): void {
    const servesHttp = Boolean(this.adapterHost?.httpAdapter);
    if (!servesHttp || this.config.get<boolean>('observability.metricsEnabled') === false) {
      return;
    }
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), QUEUE_METRICS_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  async refresh(): Promise<void> {
    if (this.running) {
      return;
    }
    this.running = true;
    try {
      const gauge = queueJobsGauge();
      for (const { name, counts } of await this.inspector.counts()) {
        for (const state of QUEUE_STATES) {
          gauge.set({ queue: name, state }, counts[state]);
        }
      }
    } catch (error) {
      this.logger.warn(`Queue metrics refresh failed: ${(error as Error).message}`);
    } finally {
      this.running = false;
    }
  }
}
