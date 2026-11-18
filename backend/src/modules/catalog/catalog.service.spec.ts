import { NotFoundDomainError } from '../../common/errors/domain.errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { CacheService } from '../../infra/redis/cache.service';
import { ProductsNotFoundError } from './catalog.errors';
import { CatalogService } from './catalog.service';

function product(retailerId: string, overrides: Record<string, unknown> = {}) {
  return {
    retailerId,
    title: `Product ${retailerId}`,
    priceMinor: 1000,
    salePriceMinor: null,
    currency: 'INR',
    imageUrl: null,
    url: null,
    availability: 'in stock',
    ...overrides,
  };
}

describe('CatalogService.getForMessaging', () => {
  const store = new Map<string, unknown>();
  const cache = {
    remember: jest.fn(async (key: string, _ttl: number, loader: () => Promise<unknown>) => {
      if (store.has(key)) return store.get(key);
      const value = await loader();
      store.set(key, value);
      return value;
    }),
    forgetPrefix: jest.fn(async (prefix: string) => {
      for (const key of [...store.keys()]) if (key.startsWith(prefix)) store.delete(key);
      return 0;
    }),
  };
  const prisma = {
    productCatalog: { findFirst: jest.fn() },
    product: { findMany: jest.fn() },
  };
  const service = new CatalogService(
    prisma as unknown as PrismaService,
    cache as unknown as CacheService,
  );

  beforeEach(() => {
    store.clear();
    jest.clearAllMocks();
    prisma.productCatalog.findFirst.mockResolvedValue({ id: 'cat-1', metaCatalogId: '998877' });
  });

  it('returns products in the requested order with the effective price', async () => {
    prisma.product.findMany.mockResolvedValue([
      product('B'),
      product('A', { salePriceMinor: 800 }),
      product('C'),
    ]);
    const result = await service.getForMessaging('org-1', 'cat-1', ['C', 'A', 'B', 'A']);
    expect(result.metaCatalogId).toBe('998877');
    expect(result.products.map((p) => p.retailerId)).toEqual(['C', 'A', 'B']);
    expect(result.products[1].priceMinor).toBe(800);
    expect(prisma.product.findMany).toHaveBeenCalledWith({
      where: {
        organizationId: 'org-1',
        catalogId: 'cat-1',
        retailerId: { in: ['C', 'A', 'B'] },
        isActive: true,
      },
    });
  });

  it('lists missing or inactive retailer ids', async () => {
    prisma.product.findMany.mockResolvedValue([product('A')]);
    const error = await service.getForMessaging('org-1', 'cat-1', ['A', 'X', 'Y']).catch((e) => e);
    expect(error).toBeInstanceOf(ProductsNotFoundError);
    expect(error.code).toBe('PRODUCTS_NOT_FOUND');
    expect(error.details).toEqual({ missingRetailerIds: ['X', 'Y'] });
  });

  it('throws NotFound for a catalog outside the organization', async () => {
    prisma.productCatalog.findFirst.mockResolvedValue(null);
    await expect(service.getForMessaging('org-2', 'cat-1', ['A'])).rejects.toBeInstanceOf(
      NotFoundDomainError,
    );
    expect(prisma.productCatalog.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'cat-1', organizationId: 'org-2' } }),
    );
  });

  it('caches per id list and drops the cache on invalidate', async () => {
    prisma.product.findMany.mockResolvedValue([product('A')]);
    await service.getForMessaging('org-1', 'cat-1', ['A']);
    await service.getForMessaging('org-1', 'cat-1', ['A']);
    expect(prisma.product.findMany).toHaveBeenCalledTimes(1);
    await service.invalidate('cat-1');
    expect(cache.forgetPrefix).toHaveBeenCalledWith('catalog:cat-1:');
    await service.getForMessaging('org-1', 'cat-1', ['A']);
    expect(prisma.product.findMany).toHaveBeenCalledTimes(2);
  });
});
