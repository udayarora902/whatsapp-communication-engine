import { HttpClientService } from '../../../../infra/http/http-client.service';
import { IntegrationRetryableError } from '../../integrations.errors';
import { discountInput, generateDiscountCode, ShopifyAdminApi } from './shopify-admin.api';

const CREDS = { shop: 'acme.myshopify.com', accessToken: 'shpat_secret' };
const BASE = 'https://acme.myshopify.com/admin/api/2025-01';

function setup(...responses: Array<{ status: number; body?: unknown }>) {
  const requestJson = jest.fn();
  for (const response of responses) {
    requestJson.mockResolvedValueOnce({ headers: {}, rawBody: '', body: {}, ...response });
  }
  const api = new ShopifyAdminApi({ requestJson } as unknown as HttpClientService);
  return { api, requestJson };
}

describe('ShopifyAdminApi', () => {
  it('adds tags through the tagsAdd mutation with an order gid', async () => {
    const { api, requestJson } = setup({
      status: 200,
      body: { data: { tagsAdd: { node: { id: 'gid' }, userErrors: [] } } },
    });
    await api.addOrderTags(CREDS, '5612345678901', ['cod-confirmed']);
    const [url, options] = requestJson.mock.calls[0];
    expect(url).toBe(`${BASE}/graphql.json`);
    expect(options).toMatchObject({
      method: 'POST',
      headers: { 'X-Shopify-Access-Token': 'shpat_secret' },
      body: {
        variables: { id: 'gid://shopify/Order/5612345678901', tags: ['cod-confirmed'] },
      },
    });
    expect(options.body.query).toContain('tagsAdd');
  });

  it('builds a single use percentage discount through discountCodeBasicCreate', async () => {
    const { api, requestJson } = setup({
      status: 200,
      body: {
        data: {
          discountCodeBasicCreate: {
            codeDiscountNode: { id: 'gid://shopify/DiscountCodeNode/1' },
            userErrors: [],
          },
        },
      },
    });
    const created = await api.createDiscountCode(CREDS, {
      title: 'Cart recovery 10%',
      percentage: 10,
      expiresInHours: 48,
      prefix: 'CART',
    });
    expect(created.code).toMatch(/^CART[0-9A-F]{8}$/);
    expect(created.id).toBe('gid://shopify/DiscountCodeNode/1');
    const [, options] = requestJson.mock.calls[0];
    expect(options.retryOnStatuses).toEqual([429]);
    const input = options.body.variables.basicCodeDiscount;
    expect(input).toMatchObject({
      title: 'Cart recovery 10%',
      code: created.code,
      usageLimit: 1,
      appliesOncePerCustomer: true,
      customerSelection: { all: true },
      customerGets: { value: { percentage: 0.1 }, items: { all: true } },
    });
    expect(Date.parse(input.endsAt) - Date.parse(input.startsAt)).toBe(48 * 3600 * 1000);
  });

  it('supports fixed amount discounts and sanitizes prefixes', () => {
    const input = discountInput(
      { title: 't', fixedAmount: 150, expiresInHours: 1 },
      'X',
      new Date('2026-12-01T00:00:00Z'),
    );
    expect(input.customerGets.value).toEqual({
      discountAmount: { amount: 150, appliesOnEachItem: false },
    });
    expect(input.endsAt).toBe('2026-12-01T01:00:00.000Z');
    expect(generateDiscountCode('co me!back')).toMatch(/^COMEBACK[0-9A-F]{8}$/);
  });

  it('cancels through REST and treats 422 as already cancelled', async () => {
    const { api, requestJson } = setup({ status: 200 }, { status: 422 });
    expect(await api.cancelOrder(CREDS, '1', 'customer')).toEqual({
      orderId: '1',
      alreadyCancelled: false,
    });
    expect(requestJson.mock.calls[0][0]).toBe(`${BASE}/orders/1/cancel.json`);
    expect(requestJson.mock.calls[0][1]).toMatchObject({
      method: 'POST',
      body: { reason: 'customer', email: false },
    });
    expect((await api.cancelOrder(CREDS, '1', 'customer')).alreadyCancelled).toBe(true);
  });

  it('appends notes once and leaves a note that is already present', async () => {
    const { api, requestJson } = setup(
      { status: 200, body: { order: { id: 1, note: 'Gift wrap' } } },
      { status: 200, body: { order: { id: 1 } } },
      { status: 200, body: { order: { id: 1, note: 'Gift wrap\nCOD confirmed' } } },
    );
    await api.markOrderNote(CREDS, '1', 'COD confirmed');
    expect(requestJson.mock.calls[1][1]).toMatchObject({
      method: 'PUT',
      body: { order: { id: 1, note: 'Gift wrap\nCOD confirmed' } },
    });
    await api.markOrderNote(CREDS, '1', 'COD confirmed');
    expect(requestJson).toHaveBeenCalledTimes(3);
  });

  it('maps throttling, credential and validation failures', async () => {
    await expect(setup({ status: 429 }).api.getOrder(CREDS, '1')).rejects.toBeInstanceOf(
      IntegrationRetryableError,
    );
    await expect(setup({ status: 401 }).api.getOrder(CREDS, '1')).rejects.toMatchObject({
      code: 'INTEGRATION_CREDENTIALS_INVALID',
    });
    expect(await setup({ status: 404 }).api.getOrder(CREDS, '1')).toBeNull();
    const userErrors = setup({
      status: 200,
      body: { data: { tagsAdd: { userErrors: [{ field: ['id'], message: 'Order not found' }] } } },
    });
    await expect(userErrors.api.addOrderTags(CREDS, '1', ['x'])).rejects.toMatchObject({
      code: 'INTEGRATION_ACTION_REJECTED',
    });
    const throttled = setup({
      status: 200,
      body: { errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }] },
    });
    await expect(throttled.api.addOrderTags(CREDS, '1', ['x'])).rejects.toBeInstanceOf(
      IntegrationRetryableError,
    );
  });
});
