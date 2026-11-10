import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { UsageMeter } from '@prisma/client';
import { DistributedLockService } from '../../infra/redis/distributed-lock.service';
import { UsageService } from '../billing/usage.service';
import { ApiUsageCounter, currentMinute } from './api-usage.counter';

// Moves closed per minute buckets into the usage ledger. The idempotency key makes a re-run after
// a crash between record and clear harmless.
@Injectable()
export class ApiUsageFlushCron {
  private readonly logger = new Logger(ApiUsageFlushCron.name);

  constructor(
    private readonly lock: DistributedLockService,
    private readonly counter: ApiUsageCounter,
    private readonly usage: UsageService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async run(): Promise<void> {
    const handle = await this.lock.acquire('developer-api:usage-flush', 55000);
    if (!handle) {
      return;
    }
    try {
      await this.flush();
    } finally {
      await handle.release();
    }
  }

  async flush(now = Date.now()): Promise<number> {
    const openMinute = currentMinute(now);
    let flushed = 0;
    for (const bucket of await this.counter.pending()) {
      if (bucket.minute >= openMinute) {
        continue;
      }
      const quantity = await this.counter.read(bucket.organizationId, bucket.minute);
      try {
        if (quantity > 0) {
          await this.usage.record({
            organizationId: bucket.organizationId,
            meter: UsageMeter.API_REQUESTS,
            quantity,
            idempotencyKey: `api-requests:${bucket.organizationId}:${bucket.minute}`,
            metadata: { minute: bucket.minute },
          });
        }
        await this.counter.clear(bucket.organizationId, bucket.minute);
        flushed += 1;
      } catch (error) {
        this.logger.warn(
          `API usage flush failed for ${bucket.organizationId}: ${(error as Error).message}`,
        );
      }
    }
    return flushed;
  }
}
