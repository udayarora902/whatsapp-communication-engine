import { ShopifyGraphqlResponse, ShopifyProductsPage } from '../shopify-product.types';

// Recorded shape of an Admin GraphQL products page, trimmed to the fields the catalog requests.
export const productsPageFixture: ShopifyGraphqlResponse<ShopifyProductsPage> = {
  data: {
    products: {
      pageInfo: { hasNextPage: false, endCursor: 'eyJsYXN0X2lkIjoyfQ==' },
      nodes: [
        {
          id: 'gid://shopify/Product/1001',
          title: 'Linen Shirt',
          descriptionHtml:
            '<p>Breathable <strong>linen</strong> &amp; cotton.</p><ul><li>Slim fit</li></ul>',
          handle: 'linen-shirt',
          status: 'ACTIVE',
          vendor: 'Acme',
          onlineStoreUrl: null,
          featuredImage: { url: 'https://cdn.shopify.com/s/files/shirt.jpg' },
          variants: {
            pageInfo: { hasNextPage: false, endCursor: null },
            nodes: [
              {
                id: 'gid://shopify/ProductVariant/5001',
                title: 'S / Blue',
                sku: 'SHIRT-S-BLUE',
                price: '1499.00',
                compareAtPrice: '1999.00',
                inventoryQuantity: 4,
                availableForSale: true,
              },
              {
                id: 'gid://shopify/ProductVariant/5002',
                title: 'M / Blue',
                sku: '',
                price: '1499.5',
                compareAtPrice: null,
                inventoryQuantity: 0,
                availableForSale: false,
              },
              {
                id: 'gid://shopify/ProductVariant/5003',
                title: 'L / Blue',
                sku: 'SHIRT-S-BLUE',
                price: '1499.00',
                compareAtPrice: '1000.00',
                inventoryQuantity: 2,
                availableForSale: true,
              },
            ],
          },
        },
        {
          id: 'gid://shopify/Product/1002',
          title: 'Gift Card',
          descriptionHtml: '',
          handle: 'gift-card',
          status: 'DRAFT',
          vendor: null,
          onlineStoreUrl: 'https://acme.example/products/gift-card',
          featuredImage: null,
          variants: {
            pageInfo: { hasNextPage: false, endCursor: null },
            nodes: [
              {
                id: 'gid://shopify/ProductVariant/6001',
                title: 'Default Title',
                sku: null,
                price: '500.00',
                compareAtPrice: null,
                inventoryQuantity: null,
                availableForSale: true,
              },
            ],
          },
        },
      ],
    },
  },
  extensions: {
    cost: {
      requestedQueryCost: 752,
      actualQueryCost: 412,
      throttleStatus: { maximumAvailable: 2000, currentlyAvailable: 1588, restoreRate: 100 },
    },
  },
};
