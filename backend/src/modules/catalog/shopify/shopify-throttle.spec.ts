import { HttpClientService } from '../../../infra/http/http-client.service';
import { SHOPIFY_API_VERSION } from '../../integrations/connectors/shopify/shopify.connector';
import { CatalogSyncTerminalError } from '../catalog.errors';
import { productsPageFixture } from './__fixtures__/products-page';
import { ShopifyProductsClient } from './shopify-products.client';
import { isThrottledError, throttleDelayMs } from './shopify-throttle';

const status = (currentlyAvailable: number) => ({
  throttleStatus: { maximumAvailable: 2000, currentlyAvailable, restoreRate: 100 },
});

describe('throttleDelayMs', () => {
  it('does not wait when the bucket covers the next query and the margin', () => {
    expect(throttleDelayMs(status(1588), 752)).toBe(0);
    expect(throttleDelayMs(undefined, 752)).toBe(0);
  });

  it('waits for the deficit at the restore rate', () => {
    // Needs 752 + 50 points, has 302: 500 points at 100 per second.
    expect(throttleDelayMs(status(302), 752)).toBe(5000);
  });

  it('caps the wait and never asks for more than the bucket holds', () => {
    expect(throttleDelayMs(status(0), 5000)).toBe(20000);
    expect(
      throttleDelayMs(
        { throttleStatus: { maximumAvailable: 1000, currentlyAvailable: 0, restoreRate: 1 } },
        900,
      ),
    ).toBe(30000);
  });

  it('recognizes THROTTLED errors', () => {
    expect(isThrottledError([{ extensions: { code: 'THROTTLED' } }])).toBe(true);
    expect(isThrottledError([{ extensions: { code: 'ACCESS_DENIED' } }])).toBe(false);
    expect(isThrottledError(undefined)).toBe(false);
  });
});

describe('ShopifyProductsClient', () => {
  const conn = { shop: 'acme.myshopify.com', accessToken: 'shpat_secret' };

  function setup(responses: Array<{ status: number; body: unknown }>) {
    const requestJson = jest.fn();
    for (const response of responses) {
      requestJson.mockResolvedValueOnce({ ...response, headers: {}, rawBody: '' });
    }
    const client = new ShopifyProductsClient({ requestJson } as unknown as HttpClientService);
    const sleep = jest.fn().mockResolvedValue(undefined);
    client.sleep = sleep;
    return { client, requestJson, sleep };
  }

  it('posts the products query with the access token header and backs off when the bucket is low', async () => {
    const lowBucket = {
      ...productsPageFixture,
      data: {
        products: {
          ...productsPageFixture.data!.products,
          pageInfo: { hasNextPage: true, endCursor: 'c1' },
        },
      },
      extensions: { cost: { requestedQueryCost: 752, ...status(100) } },
    };
    const { client, requestJson, sleep } = setup([
      { status: 200, body: lowBucket },
      { status: 200, body: productsPageFixture },
    ]);
    const pages = [];
    for await (const page of client.products(conn)) {
      pages.push(page);
    }
    expect(pages).toHaveLength(2);
    const [url, options] = requestJson.mock.calls[0];
    expect(url).toBe(`https://acme.myshopify.com/admin/api/${SHOPIFY_API_VERSION}/graphql.json`);
    expect(options.headers).toEqual({ 'X-Shopify-Access-Token': 'shpat_secret' });
    expect(options.body.variables).toEqual({ first: 100, after: null, variants: 5 });
    expect(requestJson.mock.calls[1][1].body.variables.after).toBe('c1');
    expect(sleep).toHaveBeenCalledWith(7020);
  });

  it('retries a THROTTLED response after sleeping', async () => {
    const { client, requestJson, sleep } = setup([
      {
        status: 200,
        body: { errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }] },
      },
      { status: 200, body: { data: { product: null } } },
    ]);
    await expect(client.product(conn, 'gid://shopify/Product/1')).resolves.toBeNull();
    expect(requestJson).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(1000);
  });

  it('treats an invalid token as terminal', async () => {
    const { client } = setup([{ status: 401, body: { errors: 'Invalid API key' } }]);
    await expect(client.product(conn, 'gid://shopify/Product/1')).rejects.toBeInstanceOf(
      CatalogSyncTerminalError,
    );
  });

  it('completes variants beyond the first page with a follow up query', async () => {
    const product = {
      id: 'gid://shopify/Product/9',
      title: 'Many',
      variants: {
        pageInfo: { hasNextPage: true, endCursor: 'v1' },
        nodes: [{ id: 'gid://shopify/ProductVariant/1', price: '1.00' }],
      },
    };
    const { client, requestJson } = setup([
      { status: 200, body: { data: { product } } },
      {
        status: 200,
        body: {
          data: {
            product: {
              variants: {
                pageInfo: { hasNextPage: false, endCursor: null },
                nodes: [{ id: 'gid://shopify/ProductVariant/2', price: '2.00' }],
              },
            },
          },
        },
      },
    ]);
    const node = await client.product(conn, 'gid://shopify/Product/9');
    expect(node?.variants?.nodes?.map((v) => v.id)).toEqual([
      'gid://shopify/ProductVariant/1',
      'gid://shopify/ProductVariant/2',
    ]);
    expect(requestJson.mock.calls[1][1].body.variables).toEqual({
      id: 'gid://shopify/Product/9',
      after: 'v1',
    });
  });
});
