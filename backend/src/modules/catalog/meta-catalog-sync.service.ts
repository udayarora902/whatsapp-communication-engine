import { Injectable, Logger } from '@nestjs/common';
import { Product, ProductCatalog } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { CatalogService } from './catalog.service';
import { CatalogSyncTerminalError } from './catalog.errors';
import { buildMetaRequest, META_BATCH_LIMIT, MetaBatchRequest } from './meta/meta-batch.builder';
import { MetaBatchItemError, MetaCatalogApi } from './meta/meta-catalog.api';

const POLL_TIMEOUT_MS = 2 * 60 * 1000;
const POLL_INTERVAL_MS = 5000;
const MAX_ERRORS_IN_SUMMARY = 20;

export interface MetaSyncFlags {
  isCatalogVisible: boolean;
  isCartEnabled: boolean;
}

export interface MetaSyncResult {
  upserted: number;
  deleted: number;
  failed: number;
  timedOutHandles: number;
}

interface PreparedChunk {
  requests: MetaBatchRequest[];
  products: Product[];
}

// Pushes a catalog to its linked Meta commerce catalog with the items_batch API. CREATE versus
// UPDATE is decided by metaSyncedAt, so re-running a job after a partial failure only creates
// what Meta has not acknowledged yet.
@Injectable()
export class MetaCatalogSyncService {
  private readonly logger = new Logger(MetaCatalogSyncService.name);

  // Exposed so tests can make polling instantaneous.
  sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
  pollIntervalMs = POLL_INTERVAL_MS;
  pollTimeoutMs = POLL_TIMEOUT_MS;

  constructor(
    private readonly prisma: PrismaService,
    private readonly api: MetaCatalogApi,
    private readonly lookup: CatalogService,
  ) {}

  async push(
    organizationId: string,
    catalogId: string,
    flags: MetaSyncFlags,
  ): Promise<MetaSyncResult> {
    const catalog = await this.prisma.productCatalog.findFirst({
      where: { id: catalogId, organizationId },
    });
    if (!catalog?.channelId || !catalog.metaCatalogId) {
      throw new CatalogSyncTerminalError('Catalog is not linked to a Meta catalog', { catalogId });
    }
    const access = await this.api.channelAccess(organizationId, catalog.channelId);
    await this.setStatus(catalog, { syncStatus: 'META_SYNCING', syncError: null });
    if (access.phoneNumberId) {
      await this.api.commerceSettings(access.token, access.phoneNumberId, flags);
    }
    const result: MetaSyncResult = { upserted: 0, deleted: 0, failed: 0, timedOutHandles: 0 };
    const errors: MetaBatchItemError[] = [];
    let cursor: string | undefined;
    for (;;) {
      const rows = await this.prisma.product.findMany({
        where: { organizationId, catalogId },
        orderBy: { id: 'asc' },
        take: META_BATCH_LIMIT,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      });
      if (rows.length === 0) {
        break;
      }
      cursor = rows[rows.length - 1].id;
      const chunk = this.prepare(rows, catalog);
      if (chunk.requests.length > 0) {
        await this.sendChunk(catalog, access.token, chunk, result, errors);
      }
      if (rows.length < META_BATCH_LIMIT) {
        break;
      }
    }
    await this.setStatus(catalog, {
      syncStatus: result.failed > 0 ? 'META_PARTIAL' : 'META_SYNCED',
      syncError: summarizeErrors(result.failed, errors),
      lastMetaSyncAt: new Date(),
    });
    await this.lookup.invalidate(catalogId);
    this.logger.log({ catalogId, ...result }, 'Meta catalog sync finished');
    return result;
  }

  async recordFailure(organizationId: string, catalogId: string, message: string): Promise<void> {
    await this.prisma.productCatalog.updateMany({
      where: { id: catalogId, organizationId },
      data: { syncStatus: 'META_FAILED', syncError: message.slice(0, 1000) },
    });
  }

  private prepare(rows: Product[], catalog: ProductCatalog): PreparedChunk {
    const chunk: PreparedChunk = { requests: [], products: [] };
    for (const row of rows) {
      const request = buildMetaRequest(row, catalog.name);
      if (request) {
        chunk.requests.push(request);
        chunk.products.push(row);
      }
    }
    return chunk;
  }

  private async sendChunk(
    catalog: ProductCatalog,
    token: string,
    chunk: PreparedChunk,
    result: MetaSyncResult,
    errors: MetaBatchItemError[],
  ): Promise<void> {
    const metaCatalogId = catalog.metaCatalogId as string;
    const handles = await this.api.itemsBatch(token, metaCatalogId, chunk.requests);
    const failedIds = new Set<string>();
    for (const handle of handles) {
      const status = await this.poll(token, metaCatalogId, handle);
      if (!status) {
        result.timedOutHandles += 1;
        continue;
      }
      for (const error of status.errors) {
        if (error.id) {
          failedIds.add(error.id);
        }
        errors.push(error);
      }
    }
    const synced: string[] = [];
    const removed: string[] = [];
    chunk.products.forEach((product, index) => {
      if (failedIds.has(product.retailerId)) {
        return;
      }
      if (chunk.requests[index].method === 'DELETE') {
        removed.push(product.id);
      } else {
        synced.push(product.id);
      }
    });
    result.failed += failedIds.size;
    result.upserted += synced.length;
    result.deleted += removed.length;
    const scope = { organizationId: catalog.organizationId, catalogId: catalog.id };
    if (synced.length > 0) {
      await this.prisma.product.updateMany({
        where: { ...scope, id: { in: synced } },
        data: { metaSyncedAt: new Date() },
      });
    }
    if (removed.length > 0) {
      // Cleared so the product is created again if it is reactivated later.
      await this.prisma.product.updateMany({
        where: { ...scope, id: { in: removed } },
        data: { metaSyncedAt: null },
      });
    }
  }

  // Returns null when Meta has not finished within the time budget. The batch was accepted, so
  // its items are treated as synced and any late errors surface on the next run.
  private async poll(token: string, metaCatalogId: string, handle: string) {
    const deadline = Date.now() + this.pollTimeoutMs;
    for (;;) {
      const status = await this.api.batchStatus(token, metaCatalogId, handle);
      if (status.status === 'finished' || status.status === 'error') {
        return status;
      }
      if (Date.now() + this.pollIntervalMs > deadline) {
        return null;
      }
      await this.sleep(this.pollIntervalMs);
    }
  }

  private async setStatus(
    catalog: ProductCatalog,
    data: { syncStatus: string; syncError: string | null; lastMetaSyncAt?: Date },
  ): Promise<void> {
    await this.prisma.productCatalog.updateMany({
      where: { id: catalog.id, organizationId: catalog.organizationId },
      data,
    });
  }
}

export function summarizeErrors(failed: number, errors: MetaBatchItemError[]): string | null {
  if (errors.length === 0 && failed === 0) {
    return null;
  }
  const lines = errors
    .slice(0, MAX_ERRORS_IN_SUMMARY)
    .map((error) => `${error.id ?? 'unknown'}: ${error.message}`);
  const more =
    errors.length > MAX_ERRORS_IN_SUMMARY
      ? `; and ${errors.length - MAX_ERRORS_IN_SUMMARY} more`
      : '';
  return `Meta rejected ${Math.max(failed, errors.length)} item(s): ${lines.join('; ')}${more}`.slice(
    0,
    2000,
  );
}
