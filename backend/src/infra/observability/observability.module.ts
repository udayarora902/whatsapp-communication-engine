import { Global, Module, OnModuleInit } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { HttpMetricsInterceptor } from './http-metrics.interceptor';
import { MetricsController } from './metrics.controller';
import { ensureDefaultMetrics } from './metrics.registry';
import { MetricsService } from './metrics.service';
import { QueueInspector } from './queue-inspector.service';
import { QueueMetricsCollector } from './queue-metrics.collector';
import { RequestTimeoutInterceptor } from './request-timeout.interceptor';

// Metrics, request timeouts and queue inspection. Imported by both the API and worker roots;
// the controller and interceptors only take effect where an HTTP server exists.
@Global()
@Module({
  controllers: [MetricsController],
  providers: [
    MetricsService,
    QueueInspector,
    QueueMetricsCollector,
    { provide: APP_INTERCEPTOR, useClass: HttpMetricsInterceptor },
    { provide: APP_INTERCEPTOR, useClass: RequestTimeoutInterceptor },
  ],
  exports: [MetricsService, QueueInspector],
})
export class ObservabilityModule implements OnModuleInit {
  onModuleInit(): void {
    ensureDefaultMetrics();
  }
}
