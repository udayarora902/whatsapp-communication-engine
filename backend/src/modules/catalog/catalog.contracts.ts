export interface CatalogProductRef {
  retailerId: string;
  title: string;
  priceMinor: number;
  currency: string;
  imageUrl: string | null;
  url: string | null;
  availability: string;
}

export interface CatalogForMessaging {
  catalogId: string;
  metaCatalogId: string | null;
  products: CatalogProductRef[];
}

// Port used by messaging to resolve products for catalog, product and carousel messages.
export interface CatalogLookupPort {
  getForMessaging(
    organizationId: string,
    catalogId: string,
    retailerIds: string[],
  ): Promise<CatalogForMessaging>;
}

// Namespaced events the integrations domain emits through DomainEventPublisher when a Shopify
// products/update or products/delete webhook arrives. The catalog listens and resyncs the product.
export const SHOPIFY_PRODUCT_UPDATED_EVENT = 'integration.shopify.product_updated';
export const SHOPIFY_PRODUCT_DELETED_EVENT = 'integration.shopify.product_deleted';

export interface ShopifyProductChangedPayload extends Record<string, unknown> {
  integrationId: string;
  organizationId: string;
  // The Shopify product id, numeric (from the REST webhook) or a gid://shopify/Product/ id.
  productId: string | number;
}
