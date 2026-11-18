import { toMinorUnits } from '../catalog-money';
import { MappedProduct, ShopifyProductNode, ShopifyVariantNode } from './shopify-product.types';

const DEFAULT_VARIANT_TITLE = 'Default Title';
const MAX_DESCRIPTION = 5000;

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
};

// Shopify returns descriptions as HTML. Meta and WhatsApp render plain text only, so block level
// tags become line breaks and everything else is dropped.
export function stripHtml(html: string | null | undefined): string | null {
  if (!html) {
    return null;
  }
  const text = html
    .replace(/<\s*(script|style)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\s*\/\s*(p|div|li|h[1-6]|tr)\s*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (entity) => ENTITIES[entity] ?? entity)
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text.length > 0 ? text.slice(0, MAX_DESCRIPTION) : null;
}

// Extracts the numeric part of a Shopify global id such as gid://shopify/ProductVariant/42.
export function shopifyLegacyId(gid: string | number): string {
  const text = String(gid);
  const match = /(\d+)\s*$/.exec(text);
  return match ? match[1] : text;
}

export function shopifyProductGid(productId: string | number): string {
  const text = String(productId);
  return text.startsWith('gid://') ? text : `gid://shopify/Product/${shopifyLegacyId(text)}`;
}

// Products are keyed by "<productId>/<variantId>" so every variant of one Shopify product can be
// found again by prefix when that product is updated or deleted.
export function shopifyExternalId(productGid: string, variantGid: string): string {
  return `${shopifyLegacyId(productGid)}/${shopifyLegacyId(variantGid)}`;
}

export function shopifyExternalPrefix(productId: string | number): string {
  return `${shopifyLegacyId(productId)}/`;
}

function productUrl(product: ShopifyProductNode, shop: string): string | null {
  if (product.onlineStoreUrl) {
    return product.onlineStoreUrl;
  }
  return product.handle ? `https://${shop}/products/${product.handle}` : null;
}

function variantTitle(product: ShopifyProductNode, variant: ShopifyVariantNode): string {
  const suffix = variant.title?.trim();
  return suffix && suffix !== DEFAULT_VARIANT_TITLE
    ? `${product.title} - ${suffix}`
    : product.title;
}

export interface MapOptions {
  shop: string;
  currency: string;
  // Retailer ids already used in this sync. A SKU shared by two variants would violate the
  // (catalogId, retailerId) unique key, so later duplicates fall back to the variant id.
  seenRetailerIds?: Set<string>;
}

export function mapShopifyProduct(
  product: ShopifyProductNode,
  options: MapOptions,
): MappedProduct[] {
  const seen = options.seenRetailerIds ?? new Set<string>();
  const isActive = (product.status ?? 'ACTIVE').toUpperCase() === 'ACTIVE';
  const description = stripHtml(product.descriptionHtml);
  const url = productUrl(product, options.shop);
  const imageUrl = product.featuredImage?.url ?? null;
  const out: MappedProduct[] = [];
  for (const variant of product.variants?.nodes ?? []) {
    const price = toMinorUnits(variant.price, options.currency);
    if (price === null) {
      continue;
    }
    const compareAt = toMinorUnits(variant.compareAtPrice, options.currency);
    const variantId = shopifyLegacyId(variant.id);
    const sku = variant.sku?.trim();
    let retailerId = sku && sku.length > 0 ? sku : variantId;
    if (seen.has(retailerId)) {
      retailerId = variantId;
    }
    if (seen.has(retailerId)) {
      continue;
    }
    seen.add(retailerId);
    // Meta models a discount as the regular price plus a lower sale price. Shopify models it as
    // the selling price plus a higher compare at price, so the two are swapped here.
    const discounted = compareAt !== null && compareAt > price;
    out.push({
      retailerId,
      externalId: shopifyExternalId(product.id, variant.id),
      title: variantTitle(product, variant),
      description,
      priceMinor: discounted ? compareAt : price,
      salePriceMinor: discounted ? price : null,
      currency: options.currency,
      imageUrl,
      url,
      brand: product.vendor?.trim() || null,
      availability: variant.availableForSale ? 'in stock' : 'out of stock',
      inventory: typeof variant.inventoryQuantity === 'number' ? variant.inventoryQuantity : null,
      isActive,
    });
  }
  return out;
}
