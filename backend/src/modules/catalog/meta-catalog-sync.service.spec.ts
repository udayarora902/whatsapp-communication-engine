import { PrismaService } from '../../infra/prisma/prisma.service';
import { CatalogService } from './catalog.service';
import { MetaCatalogApi } from './meta/meta-catalog.api';
import { MetaCatalogSyncService, summarizeErrors } from './meta-catalog-sync.service';

function rows(count: number, offset = 0) {
  return Array.from({ length: count }, (_, i) => ({
    id: `p-${String(i + offset).padStart(5, '0')}`,
    retailerId: `SKU-${i + offset}`,
    title: 'Item',
    description: null,
    availability: 'in stock',
    priceMinor: 1000,
    salePriceMinor: null,
    currency: 'INR',
    url: 'https://shop.example/p',
    imageUrl: 'https://cdn.example/p.jpg',
    brand: null,
    isActive: (i + offset) % 500 !== 499,
    metaSyncedAt: (i + offset) % 500 === 499 ? new Date() : null,
  }));
}

describe('MetaCatalogSyncService', () => {
  it('sends products in chunks of at most 1000 and records per item errors', async () => {
    const pages = [rows(1000), rows(500, 1000)];
    const prisma = {
      productCatalog: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'cat-1',
          organizationId: 'org-1',
          name: 'Acme',
          channelId: 'ch-1',
          metaCatalogId: '123',
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      product: {
        findMany: jest.fn().mockImplementation(() => Promise.resolve(pages.shift() ?? [])),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
    };
    const api = {
      channelAccess: jest
        .fn()
        .mockResolvedValue({ channelId: 'ch-1', phoneNumberId: '555', token: 't' }),
      commerceSettings: jest.fn().mockResolvedValue(undefined),
      itemsBatch: jest.fn().mockResolvedValueOnce(['h1']).mockResolvedValueOnce(['h2']),
      batchStatus: jest
        .fn()
        .mockResolvedValueOnce({ status: 'in_progress', errors: [], errorsTotal: 0 })
        .mockResolvedValueOnce({
          status: 'finished',
          errors: [{ id: 'SKU-3', message: 'Invalid price' }],
          errorsTotal: 1,
        })
        .mockResolvedValueOnce({ status: 'finished', errors: [], errorsTotal: 0 }),
    };
    const service = new MetaCatalogSyncService(
      prisma as unknown as PrismaService,
      api as unknown as MetaCatalogApi,
      { invalidate: jest.fn() } as unknown as CatalogService,
    );
    service.sleep = jest.fn().mockResolvedValue(undefined);

    const result = await service.push('org-1', 'cat-1', {
      isCatalogVisible: true,
      isCartEnabled: false,
    });

    expect(api.commerceSettings).toHaveBeenCalledWith('t', '555', {
      isCatalogVisible: true,
      isCartEnabled: false,
    });
    expect(api.itemsBatch).toHaveBeenCalledTimes(2);
    const first = api.itemsBatch.mock.calls[0][2];
    expect(first).toHaveLength(1000);
    expect(first[499]).toEqual({ method: 'DELETE', data: { id: 'SKU-499' } });
    expect(first[0].method).toBe('CREATE');
    expect(api.itemsBatch.mock.calls[1][2]).toHaveLength(500);
    expect(result).toEqual({ upserted: 1496, deleted: 3, failed: 1, timedOutHandles: 0 });
    expect(service.sleep).toHaveBeenCalledTimes(1);
    const final = prisma.productCatalog.updateMany.mock.calls.at(-1)[0];
    expect(final.data).toMatchObject({ syncStatus: 'META_PARTIAL' });
    expect(final.data.syncError).toContain('SKU-3: Invalid price');
    expect(final.data.lastMetaSyncAt).toBeInstanceOf(Date);
  });

  it('summarizes errors with a bounded length', () => {
    expect(summarizeErrors(0, [])).toBeNull();
    const many = Array.from({ length: 30 }, (_, i) => ({ id: `S${i}`, message: 'bad' }));
    const text = summarizeErrors(30, many)!;
    expect(text.startsWith('Meta rejected 30 item(s): S0: bad')).toBe(true);
    expect(text).toContain('and 10 more');
  });
});
