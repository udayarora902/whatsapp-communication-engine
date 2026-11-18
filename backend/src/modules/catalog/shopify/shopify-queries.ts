// Shopify caps a single query at 1000 cost points. One hundred products with five variants each
// stays under that cap; products with more variants are completed with VARIANTS_QUERY.
export const PRODUCTS_PAGE_SIZE = 100;
export const VARIANTS_PER_PRODUCT = 5;

const VARIANT_FIELDS = `
  id title sku price compareAtPrice inventoryQuantity availableForSale
`;

const PRODUCT_FIELDS = `
  id title descriptionHtml handle status vendor onlineStoreUrl
  featuredImage { url }
`;

export const PRODUCTS_QUERY = `
query CatalogProducts($first: Int!, $after: String, $variants: Int!) {
  products(first: $first, after: $after, sortKey: ID) {
    pageInfo { hasNextPage endCursor }
    nodes {
      ${PRODUCT_FIELDS}
      variants(first: $variants) {
        pageInfo { hasNextPage endCursor }
        nodes { ${VARIANT_FIELDS} }
      }
    }
  }
}`;

export const PRODUCT_QUERY = `
query CatalogProduct($id: ID!) {
  product(id: $id) {
    ${PRODUCT_FIELDS}
    variants(first: 100) {
      pageInfo { hasNextPage endCursor }
      nodes { ${VARIANT_FIELDS} }
    }
  }
}`;

export const VARIANTS_QUERY = `
query CatalogProductVariants($id: ID!, $after: String) {
  product(id: $id) {
    variants(first: 100, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes { ${VARIANT_FIELDS} }
    }
  }
}`;
