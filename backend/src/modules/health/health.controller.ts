import { Controller, Get } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { HealthCheck, HealthCheckService, HealthIndicatorResult } from '@nestjs/terminus';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/public.decorator';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { QueueInspector } from '../../infra/observability/queue-inspector.service';
import { shutdownState } from '../../infra/observability/shutdown';
import { RedisService } from '../../infra/redis/redis.service';
import { AppInfo, buildAppInfo } from './app-info';
import { evaluateQueueHealth, failedJobThreshold } from './queue-health';

@ApiTags('health')
@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly queues: QueueInspector,
  ) {}

  @Public()
  @Get('live')
  live() {
    return { status: 'ok', uptime: process.uptime() };
  }

  @Public()
  @Get('ready')
  @HealthCheck()
  ready() {
    return this.health.check([
      async (): Promise<HealthIndicatorResult> => ({
        shutdown: { status: shutdownState.draining ? 'down' : 'up' },
      }),
      async (): Promise<HealthIndicatorResult> => ({
        database: { status: (await this.prisma.isHealthy()) ? 'up' : 'down' },
      }),
      async (): Promise<HealthIndicatorResult> => ({
        redis: { status: (await this.redis.isHealthy()) ? 'up' : 'down' },
      }),
      () => this.queueIndicator(),
    ]);
  }

  @Public()
  @Get('info')
  info(): AppInfo {
    return buildAppInfo();
  }

  private async queueIndicator(): Promise<HealthIndicatorResult> {
    const reachable = await this.queues.ping();
    const counts = reachable ? await this.queues.counts().catch(() => []) : [];
    return evaluateQueueHealth(reachable, counts, failedJobThreshold());
  }
}
