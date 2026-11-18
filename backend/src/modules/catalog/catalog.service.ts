import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { NotFoundDomainError, ValidationDomainError } from '../../common/errors/domain.errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { CacheService } from '../../infra/redis/cache.service';
import { CatalogForMessaging, CatalogLookupPort, CatalogProductRef } from './catalog.contracts';
import { ProductsNotFoundError } from './catalog.errors';

const MESSAGING_CACHE_TTL_SECONDS = 60;
const MAX_MESSAGING_PRODUCTS = 100;

export function catalogCachePrefix(catalogId: string): string {
  return `catalog:${catalogId}:`;
}

// The port messaging uses to resolve products for catalog, product and multi product messages.
// Results are cached per catalog and requested id list for a minute; every product write in this
// module calls invalidate so a price change is visible on the next send.
@Injectable()
export class CatalogService implements CatalogLookupPort {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  async getForMessaging(
    organizationId: string,
    catalogId: string,
    retailerIds: string[],
  ): Promise<CatalogForMessaging> {
    const ids = [...new Set(retailerIds.map((id) => id.trim()).filter((id) => id.length > 0))];
    if (ids.length > MAX_MESSAGING_PRODUCTS) {
      throw new ValidationDomainError(
        `At most ${MAX_MESSAGING_PRODUCTS} products can be resolved at once`,
      );
    }
    const digest = createHash('sha256').update(JSON.stringify(ids)).digest('hex').slice(0, 32);
    const key = `${catalogCachePrefix(catalogId)}msg:${organizationId}:${digest}`;
    return this.cache.remember<CatalogForMessaging>(key, MESSAGING_CACHE_TTL_SECONDS, () =>
      this.load(organizationId, catalogId, ids),
    );
  }

  async invalidate(catalogId: string): Promise<void> {
    await this.cache.forgetPrefix(catalogCachePrefix(catalogId));
  }

  // Errors are thrown from inside the loader so that failures are never cached.
  private async load(
    organizationId: string,
    catalogId: string,
    ids: string[],
  ): Promise<CatalogForMessaging> {
    const catalog = await this.prisma.productCatalog.findFirst({
      where: { id: catalogId, organizationId },
      select: { id: true, metaCatalogId: true },
    });
    if (!catalog) {
      throw new NotFoundDomainError('Catalog', catalogId);
    }
    const rows =
      ids.length === 0
        ? []
        : await this.prisma.product.findMany({
            where: { organizationId, catalogId, retailerId: { in: ids }, isActive: true },
          });
    const byId = new Map(rows.map((row) => [row.retailerId, row]));
    const missing = ids.filter((id) => !byId.has(id));
    if (missing.length > 0) {
      throw new ProductsNotFoundError(missing);
    }
    const products: CatalogProductRef[] = ids.map((id) => {
      const row = byId.get(id)!;
      return {
        retailerId: row.retailerId,
        title: row.title,
        // Messaging shows what the customer pays, which is the sale price when one is set.
        priceMinor: row.salePriceMinor ?? row.priceMinor,
        currency: row.currency,
        imageUrl: row.imageUrl,
        url: row.url,
        availability: row.availability,
      };
    });
    return { catalogId: catalog.id, metaCatalogId: catalog.metaCatalogId, products };
  }
}
