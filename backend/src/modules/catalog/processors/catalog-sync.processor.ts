import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job, UnrecoverableError } from 'bullmq';
import { DomainError } from '../../../common/errors/domain.errors';
import { QUEUES } from '../../../infra/queue/queue-names';
import { DistributedLockService } from '../../../infra/redis/distributed-lock.service';
import { CATALOG_JOBS, CatalogJobData } from '../catalog-jobs.service';
import { CatalogSyncRetryableError, CatalogSyncTerminalError } from '../catalog.errors';
import { MetaCatalogSyncService } from '../meta-catalog-sync.service';
import { ShopifyCatalogSyncService } from '../shopify-catalog-sync.service';

const LOCK_TTL_MS = 30 * 60 * 1000;

@Processor(QUEUES.CATALOG_SYNC, { concurrency: 2 })
export class CatalogSyncProcessor extends WorkerHost {
  private readonly logger = new Logger(CatalogSyncProcessor.name);

  constructor(
    private readonly shopify: ShopifyCatalogSyncService,
    private readonly meta: MetaCatalogSyncService,
    private readonly locks: DistributedLockService,
  ) {
    super();
  }

  async process(job: Job<CatalogJobData>): Promise<unknown> {
    const { organizationId, catalogId } = job.data;
    const isMeta = job.name === CATALOG_JOBS.META_PUSH;
    // Shopify imports and Meta pushes of one catalog never overlap with themselves; a job that
    // finds the lock taken is retried later with backoff.
    const lock = await this.locks.acquire(
      `catalog:${catalogId}:${isMeta ? 'meta' : 'shopify'}`,
      LOCK_TTL_MS,
    );
    if (!lock) {
      throw new CatalogSyncRetryableError('Another sync of this catalog is running');
    }
    try {
      return await this.run(job);
    } catch (error) {
      const message = (error as Error).message;
      const terminal = error instanceof CatalogSyncTerminalError || error instanceof DomainError;
      const lastAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      if (terminal || lastAttempt) {
        await (isMeta ? this.meta : this.shopify).recordFailure(organizationId, catalogId, message);
      }
      this.logger.warn({ jobId: job.id, catalogId, terminal }, `Catalog sync failed: ${message}`);
      throw terminal ? new UnrecoverableError(message) : error;
    } finally {
      await lock.release();
    }
  }

  private run(job: Job<CatalogJobData>): Promise<unknown> {
    const { organizationId, catalogId } = job.data;
    switch (job.name) {
      case CATALOG_JOBS.SHOPIFY_FULL:
        return this.shopify.fullSync(organizationId, catalogId);
      case CATALOG_JOBS.SHOPIFY_PRODUCT:
        if (!job.data.productId) {
          throw new CatalogSyncTerminalError('productId is required');
        }
        return this.shopify.productSync(organizationId, catalogId, job.data.productId);
      case CATALOG_JOBS.META_PUSH:
        return this.meta.push(organizationId, catalogId, {
          isCatalogVisible: job.data.isCatalogVisible ?? true,
          isCartEnabled: job.data.isCartEnabled ?? true,
        });
      default:
        throw new CatalogSyncTerminalError(`Unknown catalog job ${job.name}`);
    }
  }
}
