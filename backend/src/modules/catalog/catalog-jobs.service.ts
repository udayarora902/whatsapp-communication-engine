import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';
import { QUEUES } from '../../infra/queue/queue-names';
import { shopifyLegacyId } from './shopify/shopify-product.mapper';

export const CATALOG_JOBS = {
  SHOPIFY_FULL: 'shopify-full',
  SHOPIFY_PRODUCT: 'shopify-product',
  META_PUSH: 'meta-push',
} as const;

export type CatalogJobName = (typeof CATALOG_JOBS)[keyof typeof CATALOG_JOBS];

export interface CatalogJobData {
  organizationId: string;
  catalogId: string;
  productId?: string;
  isCatalogVisible?: boolean;
  isCartEnabled?: boolean;
}

export interface EnqueuedJob {
  jobId: string;
  // BullMQ keeps the earlier job for a duplicate id, so a repeat request within the same bucket
  // reports that job's state (for example completed) instead of queueing new work.
  state: string;
}

const SYNC_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 30000 },
  removeOnComplete: { age: 3600, count: 1000 },
  removeOnFail: { age: 7 * 24 * 3600 },
};

function epochMinute(now = Date.now()): number {
  return Math.floor(now / 60000);
}

// Job ids follow the three part rule (catalog:{id}:{step}). Full syncs are bucketed by minute so a
// double click or an overlapping cron run collapses into one job.
export function shopifyFullJobId(catalogId: string, now = Date.now()): string {
  return `catalog:${catalogId}:shopify-${epochMinute(now)}`;
}

export function metaPushJobId(catalogId: string, now = Date.now()): string {
  return `catalog:${catalogId}:meta-${epochMinute(now)}`;
}

// Product webhooks arrive in bursts while a merchant edits; the per second bucket collapses the
// burst without losing a later edit for long.
export function shopifyProductJobId(
  catalogId: string,
  productId: string,
  now = Date.now(),
): string {
  return `catalog:${catalogId}:product-${shopifyLegacyId(productId)}-${Math.floor(now / 1000)}`;
}

@Injectable()
export class CatalogJobsService {
  constructor(@InjectQueue(QUEUES.CATALOG_SYNC) private readonly queue: Queue<CatalogJobData>) {}

  enqueueShopifyFull(organizationId: string, catalogId: string): Promise<EnqueuedJob> {
    return this.add(CATALOG_JOBS.SHOPIFY_FULL, shopifyFullJobId(catalogId), {
      organizationId,
      catalogId,
    });
  }

  enqueueShopifyProduct(
    organizationId: string,
    catalogId: string,
    productId: string,
  ): Promise<EnqueuedJob> {
    return this.add(CATALOG_JOBS.SHOPIFY_PRODUCT, shopifyProductJobId(catalogId, productId), {
      organizationId,
      catalogId,
      productId: shopifyLegacyId(productId),
    });
  }

  enqueueMetaPush(
    organizationId: string,
    catalogId: string,
    flags: { isCatalogVisible: boolean; isCartEnabled: boolean },
  ): Promise<EnqueuedJob> {
    return this.add(CATALOG_JOBS.META_PUSH, metaPushJobId(catalogId), {
      organizationId,
      catalogId,
      ...flags,
    });
  }

  private async add(
    name: CatalogJobName,
    jobId: string,
    data: CatalogJobData,
  ): Promise<EnqueuedJob> {
    const job = await this.queue.add(name, data, { ...SYNC_JOB_OPTIONS, jobId });
    return { jobId: job.id ?? jobId, state: await job.getState() };
  }
}
