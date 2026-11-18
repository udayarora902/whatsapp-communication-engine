import { Injectable, Logger } from '@nestjs/common';
import { HttpClientService } from '../../../infra/http/http-client.service';
import { SHOPIFY_API_VERSION } from '../../integrations/connectors/shopify/shopify.connector';
import { CatalogSyncRetryableError, CatalogSyncTerminalError } from '../catalog.errors';
import {
  PRODUCT_QUERY,
  PRODUCTS_PAGE_SIZE,
  PRODUCTS_QUERY,
  VARIANTS_PER_PRODUCT,
  VARIANTS_QUERY,
} from './shopify-queries';
import {
  ShopifyGraphqlCost,
  ShopifyGraphqlResponse,
  ShopifyProductNode,
  ShopifyProductsPage,
  ShopifySingleProduct,
  ShopifyVariantNode,
} from './shopify-product.types';
import { isThrottledError, throttleDelayMs } from './shopify-throttle';

export interface ShopifyConnection {
  shop: string;
  accessToken: string;
}

const MAX_THROTTLE_RETRIES = 6;
const DEFAULT_QUERY_COST = 200;

type VariantConnection = NonNullable<ShopifyProductNode['variants']>;

// Pages through the Shopify Admin GraphQL API. It owns throttling: after every response it reads
// extensions.cost.throttleStatus and sleeps before the next call when the bucket is low, and it
// retries THROTTLED responses after waiting for the bucket to refill.
@Injectable()
export class ShopifyProductsClient {
  private readonly logger = new Logger(ShopifyProductsClient.name);
  // Throttle buckets are per shop, so the last seen cost is tracked per shop domain.
  private readonly lastCost = new Map<string, ShopifyGraphqlCost>();

  constructor(private readonly http: HttpClientService) {}

  // Exposed so tests can observe or skip the waits.
  sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

  async *products(conn: ShopifyConnection): AsyncGenerator<ShopifyProductNode[]> {
    let after: string | null = null;
    for (;;) {
      const data: ShopifyProductsPage = await this.query<ShopifyProductsPage>(
        conn,
        PRODUCTS_QUERY,
        {
          first: PRODUCTS_PAGE_SIZE,
          after,
          variants: VARIANTS_PER_PRODUCT,
        },
      );
      const nodes = data.products?.nodes ?? [];
      for (const node of nodes) {
        await this.completeVariants(conn, node);
      }
      yield nodes;
      if (!data.products?.pageInfo?.hasNextPage || !data.products.pageInfo.endCursor) {
        return;
      }
      after = data.products.pageInfo.endCursor;
    }
  }

  async product(conn: ShopifyConnection, gid: string): Promise<ShopifyProductNode | null> {
    const data = await this.query<ShopifySingleProduct>(conn, PRODUCT_QUERY, { id: gid });
    if (!data.product) {
      return null;
    }
    await this.completeVariants(conn, data.product);
    return data.product;
  }

  private async completeVariants(conn: ShopifyConnection, node: ShopifyProductNode): Promise<void> {
    let connection: VariantConnection | null | undefined = node.variants;
    const all: ShopifyVariantNode[] = [...(connection?.nodes ?? [])];
    while (connection?.pageInfo?.hasNextPage && connection.pageInfo.endCursor) {
      const data: { product: { variants: VariantConnection } | null } = await this.query(
        conn,
        VARIANTS_QUERY,
        { id: node.id, after: connection.pageInfo.endCursor },
      );
      connection = data.product?.variants;
      all.push(...(connection?.nodes ?? []));
    }
    node.variants = { nodes: all, pageInfo: { hasNextPage: false } };
  }

  private async query<T>(
    conn: ShopifyConnection,
    query: string,
    variables: Record<string, unknown>,
  ): Promise<T> {
    for (let attempt = 0; ; attempt += 1) {
      const previous = this.lastCost.get(conn.shop);
      const wait = throttleDelayMs(previous, previous?.requestedQueryCost ?? DEFAULT_QUERY_COST);
      if (wait > 0) {
        await this.sleep(wait);
      }
      const response = await this.http.requestJson<ShopifyGraphqlResponse<T>>(
        `https://${conn.shop}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`,
        {
          method: 'POST',
          headers: { 'X-Shopify-Access-Token': conn.accessToken },
          body: { query, variables },
          retries: 3,
          timeoutMs: 30000,
        },
      );
      if (response.status === 401 || response.status === 403) {
        throw new CatalogSyncTerminalError('Shopify rejected the access token', {
          status: response.status,
        });
      }
      if (response.status >= 500 || response.status === 429) {
        throw new CatalogSyncRetryableError('Shopify is temporarily unavailable', {
          status: response.status,
        });
      }
      if (response.status >= 400) {
        throw new CatalogSyncTerminalError('Shopify rejected the products query', {
          status: response.status,
        });
      }
      const body = response.body ?? {};
      const cost = body.extensions?.cost;
      if (cost) {
        this.lastCost.set(conn.shop, cost);
      }
      if (isThrottledError(body.errors)) {
        if (attempt >= MAX_THROTTLE_RETRIES) {
          throw new CatalogSyncRetryableError('Shopify kept throttling the products query');
        }
        this.logger.debug({ shop: conn.shop, attempt }, 'Shopify throttled the catalog sync');
        // A THROTTLED response may omit the cost block; force at least one restore interval.
        await this.sleep(Math.max(throttleDelayMs(cost, DEFAULT_QUERY_COST), 1000));
        continue;
      }
      if (body.errors?.length || !body.data) {
        throw new CatalogSyncTerminalError('Shopify returned GraphQL errors', {
          errors: (body.errors ?? []).map((error) => error.message ?? 'unknown').slice(0, 5),
        });
      }
      return body.data;
    }
  }
}
