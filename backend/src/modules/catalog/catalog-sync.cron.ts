import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CatalogSource } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { DistributedLockService } from '../../infra/redis/distributed-lock.service';
import { CatalogJobsService } from './catalog-jobs.service';

const BATCH_SIZE = 100;

// Webhooks keep SHOPIFY catalogs fresh during the day; the nightly full sync repairs anything a
// missed webhook left behind and deactivates products deleted while webhooks were down.
@Injectable()
export class CatalogSyncCron {
  private readonly logger = new Logger(CatalogSyncCron.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly locks: DistributedLockService,
    private readonly jobs: CatalogJobsService,
  ) {}

  @Cron('30 2 * * *', { timeZone: 'UTC' })
  async run(): Promise<void> {
    const handle = await this.locks.acquire('catalog:shopify-daily', 60 * 60 * 1000);
    if (!handle) {
      return;
    }
    try {
      const count = await this.enqueueAll();
      this.logger.log({ count }, 'Queued nightly Shopify catalog syncs');
    } finally {
      await handle.release();
    }
  }

  async enqueueAll(): Promise<number> {
    let cursor: string | undefined;
    let count = 0;
    for (;;) {
      const batch = await this.prisma.productCatalog.findMany({
        where: { source: CatalogSource.SHOPIFY, integrationId: { not: null } },
        select: { id: true, organizationId: true },
        orderBy: { id: 'asc' },
        take: BATCH_SIZE,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      });
      for (const catalog of batch) {
        await this.jobs.enqueueShopifyFull(catalog.organizationId, catalog.id);
        count += 1;
      }
      if (batch.length < BATCH_SIZE) {
        return count;
      }
      cursor = batch[batch.length - 1].id;
    }
  }
}
