import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ChannelStatus } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { DistributedLockService } from '../../infra/redis/distributed-lock.service';
import { ChannelHealthService } from './channel-health.service';

const LOCK = 'channels:health-sweep';
const BATCH = 50;
const CONCURRENCY = 5;

// Periodic health checks for connected channels. ChannelHealthService.check moves channels between
// statuses and emits CHANNEL_STATUS_CHANGED only on transitions, so a quiet run emits nothing.
@Injectable()
export class ChannelHealthCron {
  private readonly logger = new Logger(ChannelHealthCron.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly locks: DistributedLockService,
    private readonly health: ChannelHealthService,
  ) {}

  @Cron('*/10 * * * *')
  async run(): Promise<number> {
    const lock = await this.locks.acquire(LOCK, 9 * 60 * 1000);
    if (!lock) {
      return 0;
    }
    try {
      return await this.sweep();
    } catch (error) {
      this.logger.error({ err: (error as Error).message }, 'Channel health sweep failed');
      return 0;
    } finally {
      await lock.release();
    }
  }

  async sweep(): Promise<number> {
    let cursor: string | undefined;
    let checked = 0;
    for (;;) {
      const batch = await this.prisma.channel.findMany({
        where: { status: ChannelStatus.CONNECTED, deletedAt: null },
        select: { id: true, organizationId: true },
        orderBy: { id: 'asc' },
        take: BATCH,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      for (let i = 0; i < batch.length; i += CONCURRENCY) {
        const slice = batch.slice(i, i + CONCURRENCY);
        const results = await Promise.allSettled(
          slice.map((c) => this.health.check(c.organizationId, c.id)),
        );
        results.forEach((result, index) => {
          if (result.status === 'rejected') {
            this.logger.warn(
              { channelId: slice[index].id, err: (result.reason as Error).message },
              'Channel health check errored',
            );
          }
        });
        checked += slice.length;
      }
      if (batch.length < BATCH) {
        return checked;
      }
      cursor = batch[batch.length - 1].id;
    }
  }
}
