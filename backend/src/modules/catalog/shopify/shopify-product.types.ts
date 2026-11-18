export interface ShopifyVariantNode {
  id: string;
  title?: string | null;
  sku?: string | null;
  price?: string | null;
  compareAtPrice?: string | null;
  inventoryQuantity?: number | null;
  availableForSale?: boolean | null;
}

export interface ShopifyProductNode {
  id: string;
  title: string;
  descriptionHtml?: string | null;
  handle?: string | null;
  status?: string | null;
  vendor?: string | null;
  onlineStoreUrl?: string | null;
  featuredImage?: { url?: string | null } | null;
  variants?: {
    nodes?: ShopifyVariantNode[];
    pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
  } | null;
}

export interface ShopifyThrottleStatus {
  maximumAvailable: number;
  currentlyAvailable: number;
  restoreRate: number;
}

export interface ShopifyGraphqlCost {
  requestedQueryCost?: number;
  actualQueryCost?: number | null;
  throttleStatus?: ShopifyThrottleStatus;
}

export interface ShopifyGraphqlResponse<T> {
  data?: T | null;
  errors?: Array<{ message?: string; extensions?: { code?: string } }>;
  extensions?: { cost?: ShopifyGraphqlCost };
}

export interface ShopifyProductsPage {
  products: {
    nodes: ShopifyProductNode[];
    pageInfo: { hasNextPage: boolean; endCursor?: string | null };
  };
}

export interface ShopifySingleProduct {
  product: ShopifyProductNode | null;
}

// The normalized row written to the products table. Prices are already in minor units.
export interface MappedProduct {
  retailerId: string;
  externalId: string;
  title: string;
  description: string | null;
  priceMinor: number;
  salePriceMinor: number | null;
  currency: string;
  imageUrl: string | null;
  url: string | null;
  brand: string | null;
  availability: 'in stock' | 'out of stock';
  inventory: number | null;
  isActive: boolean;
}
