import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DistributedLockService } from '../../infra/redis/distributed-lock.service';
import { RetentionService } from './retention.service';

// Long enough to cover a large first run; the lock is released as soon as the run finishes.
const LOCK_TTL_MS = 2 * 60 * 60 * 1000;

@Injectable()
export class RetentionCron {
  private readonly logger = new Logger(RetentionCron.name);

  constructor(
    private readonly locks: DistributedLockService,
    private readonly retention: RetentionService,
  ) {}

  @Cron('0 3 * * *', { name: 'maintenance-retention', timeZone: 'UTC' })
  async runDaily(): Promise<void> {
    const handle = await this.locks.acquire('maintenance:retention', LOCK_TTL_MS);
    if (!handle) {
      this.logger.debug('Retention job already running on another worker');
      return;
    }
    try {
      await this.retention.run();
    } catch (error) {
      this.logger.error(`Retention run failed: ${(error as Error).message}`);
    } finally {
      await handle.release();
    }
  }
}
