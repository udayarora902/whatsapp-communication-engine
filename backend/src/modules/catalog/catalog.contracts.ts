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
  getForMessaging(organizationId: string, catalogId: string, retailerIds: string[]): Promise<CatalogForMessaging>;
}
