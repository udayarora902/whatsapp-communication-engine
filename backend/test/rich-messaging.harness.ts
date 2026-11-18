import { NotFoundDomainError } from '../src/common/errors/domain.errors';

export const CATALOG = '5b0c5d36-6f39-4a55-9a3e-0f6f1d2b7a10';
export const UNSYNCED = '7a1d2c3b-1111-4a55-9a3e-0f6f1d2b7a10';
export const META_CATALOG = '1489071918471987';
export const SKUS = Array.from({ length: 40 }, (_, i) => `SKU-${i + 1}`);
export const owners = new Map<string, string>();

// Stands in for the catalog domain: one synced catalog with 40 products and one never synced.
export const fakeCatalog = {
  getForMessaging: async (organizationId: string, catalogId: string) => {
    if (owners.get(catalogId) !== organizationId) {
      throw new NotFoundDomainError('Catalog', catalogId);
    }
    return {
      catalogId,
      metaCatalogId: catalogId === CATALOG ? META_CATALOG : null,
      products: SKUS.map((retailerId) => ({
        retailerId,
        title: retailerId,
        priceMinor: 49900,
        currency: 'INR',
        imageUrl: null,
        url: null,
        availability: 'in stock',
      })),
    };
  },
};
