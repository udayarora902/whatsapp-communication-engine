import { Injectable, Logger } from '@nestjs/common';
import {
  CatalogSource,
  IntegrationProvider,
  IntegrationStatus,
  ProductCatalog,
} from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { assertShopDomain } from '../integrations/connectors/shopify/shopify.connector';
import { IntegrationCredentialsService } from '../integrations/integration-credentials.service';
import { chunk } from './catalog-money';
import { CatalogService } from './catalog.service';
import { CatalogSyncTerminalError } from './catalog.errors';
import {
  mapShopifyProduct,
  shopifyExternalPrefix,
  shopifyProductGid,
} from './shopify/shopify-product.mapper';
import { MappedProduct } from './shopify/shopify-product.types';
import { ShopifyConnection, ShopifyProductsClient } from './shopify/shopify-products.client';

export const SHOPIFY_UPSERT_BATCH = 200;

export interface ShopifySyncResult {
  upserted: number;
  deactivated: number;
}

// Imports Shopify products into a SHOPIFY catalog. Every write is an upsert keyed by
// (catalogId, retailerId), so a retried or repeated job converges on the same rows.
@Injectable()
export class ShopifyCatalogSyncService {
  private readonly logger = new Logger(ShopifyCatalogSyncService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly credentials: IntegrationCredentialsService,
    private readonly client: ShopifyProductsClient,
    private readonly lookup: CatalogService,
  ) {}

  async fullSync(organizationId: string, catalogId: string): Promise<ShopifySyncResult> {
    const catalog = await this.requireCatalog(organizationId, catalogId);
    const conn = await this.connection(organizationId, catalog);
    await this.setStatus(catalog, { syncStatus: 'SHOPIFY_SYNCING', syncError: null });
    // Rows touched by this run get an updatedAt after this instant; anything older was not seen.
    const startedAt = new Date();
    const seen = new Set<string>();
    let buffer: MappedProduct[] = [];
    let upserted = 0;
    for await (const page of this.client.products(conn)) {
      for (const node of page) {
        buffer.push(
          ...mapShopifyProduct(node, {
            shop: conn.shop,
            currency: catalog.currency,
            seenRetailerIds: seen,
          }),
        );
      }
      while (buffer.length >= SHOPIFY_UPSERT_BATCH) {
        upserted += await this.upsert(catalog, buffer.slice(0, SHOPIFY_UPSERT_BATCH));
        buffer = buffer.slice(SHOPIFY_UPSERT_BATCH);
      }
    }
    if (buffer.length > 0) {
      upserted += await this.upsert(catalog, buffer);
    }
    const stale = await this.prisma.product.updateMany({
      where: { organizationId, catalogId, isActive: true, updatedAt: { lt: startedAt } },
      data: { isActive: false },
    });
    await this.setStatus(catalog, {
      syncStatus: 'SHOPIFY_SYNCED',
      syncError: null,
      lastSyncedAt: new Date(),
    });
    await this.lookup.invalidate(catalogId);
    this.logger.log({ catalogId, upserted, deactivated: stale.count }, 'Shopify catalog synced');
    return { upserted, deactivated: stale.count };
  }

  // Resyncs the variants of one Shopify product. A product that no longer exists, or that is no
  // longer active, has all its variants deactivated.
  async productSync(
    organizationId: string,
    catalogId: string,
    productId: string,
  ): Promise<ShopifySyncResult> {
    const catalog = await this.requireCatalog(organizationId, catalogId);
    const conn = await this.connection(organizationId, catalog);
    const node = await this.client.product(conn, shopifyProductGid(productId));
    const mapped = node
      ? mapShopifyProduct(node, { shop: conn.shop, currency: catalog.currency })
      : [];
    let upserted = 0;
    for (const batch of chunk(mapped, SHOPIFY_UPSERT_BATCH)) {
      upserted += await this.upsert(catalog, batch);
    }
    const stale = await this.prisma.product.updateMany({
      where: {
        organizationId,
        catalogId,
        isActive: true,
        externalId: { startsWith: shopifyExternalPrefix(productId) },
        retailerId: { notIn: mapped.filter((p) => p.isActive).map((p) => p.retailerId) },
      },
      data: { isActive: false },
    });
    await this.lookup.invalidate(catalogId);
    return { upserted, deactivated: stale.count };
  }

  async recordFailure(organizationId: string, catalogId: string, message: string): Promise<void> {
    await this.prisma.productCatalog.updateMany({
      where: { id: catalogId, organizationId },
      data: { syncStatus: 'SHOPIFY_FAILED', syncError: message.slice(0, 1000) },
    });
  }

  private async upsert(catalog: ProductCatalog, products: MappedProduct[]): Promise<number> {
    await this.prisma.$transaction(
      products.map((product) =>
        this.prisma.product.upsert({
          where: {
            catalogId_retailerId: { catalogId: catalog.id, retailerId: product.retailerId },
          },
          create: { ...product, organizationId: catalog.organizationId, catalogId: catalog.id },
          update: product,
        }),
      ),
    );
    return products.length;
  }

  private async requireCatalog(organizationId: string, catalogId: string): Promise<ProductCatalog> {
    const catalog = await this.prisma.productCatalog.findFirst({
      where: { id: catalogId, organizationId },
    });
    if (!catalog || catalog.source !== CatalogSource.SHOPIFY || !catalog.integrationId) {
      throw new CatalogSyncTerminalError('Catalog is not a linked SHOPIFY catalog', { catalogId });
    }
    return catalog;
  }

  private async connection(
    organizationId: string,
    catalog: ProductCatalog,
  ): Promise<ShopifyConnection> {
    const integration = await this.prisma.integration.findFirst({
      where: {
        id: catalog.integrationId ?? undefined,
        organizationId,
        provider: IntegrationProvider.SHOPIFY,
        deletedAt: null,
      },
    });
    if (!integration || integration.status !== IntegrationStatus.CONNECTED) {
      throw new CatalogSyncTerminalError('The Shopify integration is not connected');
    }
    const credentials = this.credentials.decrypt(integration);
    const config = (integration.config ?? {}) as Record<string, unknown>;
    const shopValue =
      credentials.shop ??
      (typeof config.shop === 'string' ? config.shop : undefined) ??
      integration.externalAccountId ??
      undefined;
    if (!credentials.accessToken) {
      throw new CatalogSyncTerminalError('The Shopify integration has no access token');
    }
    try {
      // The domain check also keeps tenant supplied values from steering requests elsewhere.
      return { shop: assertShopDomain(shopValue), accessToken: credentials.accessToken };
    } catch {
      throw new CatalogSyncTerminalError('The Shopify integration has an invalid shop domain');
    }
  }

  private async setStatus(
    catalog: ProductCatalog,
    data: { syncStatus: string; syncError: string | null; lastSyncedAt?: Date },
  ): Promise<void> {
    await this.prisma.productCatalog.updateMany({
      where: { id: catalog.id, organizationId: catalog.organizationId },
      data,
    });
  }
}
