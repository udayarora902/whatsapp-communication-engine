import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { CatalogSource } from '@prisma/client';
import { DomainEvent } from '../../../common/events/event-names';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { CatalogJobsService } from '../catalog-jobs.service';
import {
  SHOPIFY_PRODUCT_DELETED_EVENT,
  SHOPIFY_PRODUCT_UPDATED_EVENT,
  ShopifyProductChangedPayload,
} from '../catalog.contracts';

// Thin listener: it maps a Shopify product change to targeted resync jobs for every SHOPIFY
// catalog fed by that integration. The job reads the product from Shopify, so update and delete
// share one path and a stale or reordered event cannot overwrite newer data.
@Injectable()
export class ShopifyProductListener {
  private readonly logger = new Logger(ShopifyProductListener.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jobs: CatalogJobsService,
  ) {}

  @OnEvent(SHOPIFY_PRODUCT_UPDATED_EVENT, { async: true, promisify: true })
  onUpdated(event: DomainEvent<ShopifyProductChangedPayload>): Promise<number> {
    return this.handle(event);
  }

  @OnEvent(SHOPIFY_PRODUCT_DELETED_EVENT, { async: true, promisify: true })
  onDeleted(event: DomainEvent<ShopifyProductChangedPayload>): Promise<number> {
    return this.handle(event);
  }

  async handle(event: DomainEvent<ShopifyProductChangedPayload>): Promise<number> {
    try {
      const payload = event.payload ?? ({} as ShopifyProductChangedPayload);
      const organizationId = payload.organizationId ?? event.organizationId;
      const { integrationId, productId } = payload;
      if (!organizationId || !integrationId || productId === undefined || productId === null) {
        return 0;
      }
      const catalogs = await this.prisma.productCatalog.findMany({
        where: { organizationId, integrationId, source: CatalogSource.SHOPIFY },
        select: { id: true },
        take: 50,
      });
      for (const catalog of catalogs) {
        await this.jobs.enqueueShopifyProduct(organizationId, catalog.id, String(productId));
      }
      return catalogs.length;
    } catch (error) {
      this.logger.error(`Failed to queue Shopify product resync: ${(error as Error).message}`);
      return 0;
    }
  }
}
