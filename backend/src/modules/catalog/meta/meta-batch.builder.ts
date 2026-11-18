import { formatMetaPrice } from '../catalog-money';

// Meta accepts at most 1000 item requests per items_batch call.
export const META_BATCH_LIMIT = 1000;

export type MetaBatchMethod = 'CREATE' | 'UPDATE' | 'DELETE';

export interface MetaProductInput {
  retailerId: string;
  title: string;
  description: string | null;
  availability: string;
  priceMinor: number;
  salePriceMinor: number | null;
  currency: string;
  url: string | null;
  imageUrl: string | null;
  brand: string | null;
  isActive: boolean;
  metaSyncedAt: Date | null;
}

export interface MetaBatchRequest {
  method: MetaBatchMethod;
  data: Record<string, string>;
}

export interface MetaItemsBatchBody {
  item_type: 'PRODUCT_ITEM';
  requests: MetaBatchRequest[];
}

// Active products are created the first time and updated afterwards. Inactive products are only
// deleted when they were pushed before; otherwise Meta has nothing to remove and null is returned.
export function buildMetaRequest(
  product: MetaProductInput,
  fallbackBrand: string,
): MetaBatchRequest | null {
  if (!product.isActive) {
    return product.metaSyncedAt ? { method: 'DELETE', data: { id: product.retailerId } } : null;
  }
  const data: Record<string, string> = {
    id: product.retailerId,
    title: product.title.slice(0, 200),
    description: (product.description ?? product.title).slice(0, 9999),
    availability: product.availability === 'out of stock' ? 'out of stock' : 'in stock',
    condition: 'new',
    price: formatMetaPrice(product.priceMinor, product.currency),
    brand: (product.brand ?? fallbackBrand).slice(0, 100),
  };
  if (product.salePriceMinor !== null && product.salePriceMinor < product.priceMinor) {
    data.sale_price = formatMetaPrice(product.salePriceMinor, product.currency);
  }
  if (product.url) {
    data.link = product.url;
  }
  if (product.imageUrl) {
    data.image_link = product.imageUrl;
  }
  return { method: product.metaSyncedAt ? 'UPDATE' : 'CREATE', data };
}

export function buildItemsBatchBody(requests: MetaBatchRequest[]): MetaItemsBatchBody {
  if (requests.length > META_BATCH_LIMIT) {
    throw new Error(`items_batch accepts at most ${META_BATCH_LIMIT} requests`);
  }
  return { item_type: 'PRODUCT_ITEM', requests };
}
