import { productsPageFixture } from './__fixtures__/products-page';
import {
  mapShopifyProduct,
  shopifyExternalPrefix,
  shopifyLegacyId,
  shopifyProductGid,
  stripHtml,
} from './shopify-product.mapper';

const nodes = productsPageFixture.data!.products.nodes;

describe('mapShopifyProduct', () => {
  it('turns every variant into a product with minor unit prices', () => {
    const seen = new Set<string>();
    const rows = mapShopifyProduct(nodes[0], {
      shop: 'acme.myshopify.com',
      currency: 'INR',
      seenRetailerIds: seen,
    });
    expect(rows).toHaveLength(3);
    expect(rows[0]).toEqual({
      retailerId: 'SHIRT-S-BLUE',
      externalId: '1001/5001',
      title: 'Linen Shirt - S / Blue',
      description: 'Breathable linen & cotton.\nSlim fit',
      priceMinor: 199900,
      salePriceMinor: 149900,
      currency: 'INR',
      imageUrl: 'https://cdn.shopify.com/s/files/shirt.jpg',
      url: 'https://acme.myshopify.com/products/linen-shirt',
      brand: 'Acme',
      availability: 'in stock',
      inventory: 4,
      isActive: true,
    });
  });

  it('falls back to the variant id when the sku is missing or already used', () => {
    const rows = mapShopifyProduct(nodes[0], { shop: 'acme.myshopify.com', currency: 'INR' });
    expect(rows.map((row) => row.retailerId)).toEqual(['SHIRT-S-BLUE', '5002', '5003']);
    expect(rows[1]).toMatchObject({
      priceMinor: 149950,
      salePriceMinor: null,
      availability: 'out of stock',
      inventory: 0,
    });
  });

  it('ignores a compareAtPrice that is not higher than the price', () => {
    const rows = mapShopifyProduct(nodes[0], { shop: 'acme.myshopify.com', currency: 'INR' });
    expect(rows[2]).toMatchObject({ priceMinor: 149900, salePriceMinor: null });
  });

  it('keeps non active products inactive and prefers the online store url', () => {
    const [row] = mapShopifyProduct(nodes[1], { shop: 'acme.myshopify.com', currency: 'INR' });
    expect(row).toMatchObject({
      retailerId: '6001',
      title: 'Gift Card',
      description: null,
      url: 'https://acme.example/products/gift-card',
      imageUrl: null,
      brand: null,
      isActive: false,
      inventory: null,
    });
  });

  it('shares the seen set across products so retailer ids stay unique per sync', () => {
    const seen = new Set<string>(['SHIRT-S-BLUE']);
    const rows = mapShopifyProduct(nodes[0], {
      shop: 'acme.myshopify.com',
      currency: 'INR',
      seenRetailerIds: seen,
    });
    expect(rows[0].retailerId).toBe('5001');
    expect(seen.has('5003')).toBe(true);
  });
});

describe('Shopify id helpers', () => {
  it('extracts numeric ids and builds gids and prefixes', () => {
    expect(shopifyLegacyId('gid://shopify/ProductVariant/42')).toBe('42');
    expect(shopifyLegacyId(42)).toBe('42');
    expect(shopifyProductGid(7)).toBe('gid://shopify/Product/7');
    expect(shopifyProductGid('gid://shopify/Product/7')).toBe('gid://shopify/Product/7');
    expect(shopifyExternalPrefix('gid://shopify/Product/7')).toBe('7/');
  });
});

describe('stripHtml', () => {
  it('removes scripts, tags and entities', () => {
    expect(stripHtml('<script>alert(1)</script><h2>Title</h2><p>A&nbsp;&lt;b&gt;</p>')).toBe(
      'Title\nA <b>',
    );
    expect(stripHtml('   ')).toBeNull();
    expect(stripHtml(null)).toBeNull();
  });
});
