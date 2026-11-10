import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ChannelStatus, ProviderKind, TemplateStatus } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { DistributedLockService } from '../../infra/redis/distributed-lock.service';
import { TemplatesService } from './templates.service';

const LOCK = 'templates:status-sync';
const BATCH = 25;

// Safety net for missed message_template_status_update webhooks: channels that still have PENDING
// templates are re-synced from Meta every 30 minutes.
@Injectable()
export class TemplateSyncCron {
  private readonly logger = new Logger(TemplateSyncCron.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly locks: DistributedLockService,
    private readonly templates: TemplatesService,
  ) {}

  @Cron('*/30 * * * *')
  async run(): Promise<number> {
    const lock = await this.locks.acquire(LOCK, 25 * 60 * 1000);
    if (!lock) {
      return 0;
    }
    try {
      return await this.syncPending();
    } catch (error) {
      this.logger.error({ err: (error as Error).message }, 'Template status sync failed');
      return 0;
    } finally {
      await lock.release();
    }
  }

  async syncPending(): Promise<number> {
    let cursor: string | undefined;
    let synced = 0;
    for (;;) {
      const channels = await this.prisma.channel.findMany({
        where: {
          provider: ProviderKind.META_CLOUD,
          status: ChannelStatus.CONNECTED,
          deletedAt: null,
          templates: { some: { status: TemplateStatus.PENDING } },
        },
        select: { id: true, organizationId: true },
        orderBy: { id: 'asc' },
        take: BATCH,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      });
      for (const channel of channels) {
        try {
          await this.templates.sync(channel.organizationId, channel.id);
          synced += 1;
        } catch (error) {
          this.logger.warn(
            { channelId: channel.id, err: (error as Error).message },
            'Template sync for channel failed',
          );
        }
      }
      if (channels.length < BATCH) {
        return synced;
      }
      cursor = channels[channels.length - 1].id;
    }
  }
}
