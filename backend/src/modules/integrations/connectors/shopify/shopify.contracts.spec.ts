import { ConfigService } from '@nestjs/config';
import { HttpClientService } from '../../../../infra/http/http-client.service';
import { SHOPIFY_WEBHOOK_TOPICS, ShopifyConnector, shopifyQueryHmac } from './shopify.connector';

function setup(status = 200, body: unknown = {}) {
  const requestJson = jest.fn().mockResolvedValue({ status, headers: {}, body, rawBody: '' });
  const values: Record<string, string> = {
    'integrations.shopifyApiKey': 'shp-key',
    'integrations.shopifyApiSecret': 'shp-secret',
    appUrl: 'https://api.example.com',
  };
  const config = { get: (key: string) => values[key] } as unknown as ConfigService;
  return {
    connector: new ShopifyConnector({ requestJson } as unknown as HttpClientService, config),
    requestJson,
  };
}

describe('Shopify connector contracts', () => {
  it('reads app keys from integrations config for the install url', () => {
    const { connector } = setup();
    const url = new URL(connector.getInstallUrl('st', { shop: 'acme.myshopify.com' }));
    expect(url.origin + url.pathname).toBe('https://acme.myshopify.com/admin/oauth/authorize');
    expect(url.searchParams.get('client_id')).toBe('shp-key');
    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://api.example.com/api/v1/integrations/oauth/shopify/callback',
    );
  });

  it('exchanges the OAuth code with the exact token request', async () => {
    const { connector, requestJson } = setup(200, {
      access_token: 'shpat_1',
      scope: 'read_orders',
    });
    const query = { code: 'c1', shop: 'acme.myshopify.com', state: 'st', timestamp: '1' };
    const hmac = shopifyQueryHmac(query, 'shp-secret');
    const result = await connector.completeOAuth({
      code: 'c1',
      state: 'st',
      query: { ...query, hmac },
    });
    expect(requestJson).toHaveBeenCalledWith(
      'https://acme.myshopify.com/admin/oauth/access_token',
      {
        method: 'POST',
        body: { client_id: 'shp-key', client_secret: 'shp-secret', code: 'c1' },
        retries: 1,
      },
    );
    expect(result).toMatchObject({
      credentials: { accessToken: 'shpat_1', shop: 'acme.myshopify.com' },
      externalAccountId: 'acme.myshopify.com',
    });
  });

  it('rejects a callback with a bad hmac before calling Shopify', async () => {
    const { connector, requestJson } = setup();
    await expect(
      connector.completeOAuth({
        code: 'c1',
        state: 'st',
        query: { code: 'c1', shop: 'acme.myshopify.com', state: 'st', hmac: 'bad' },
      }),
    ).rejects.toMatchObject({ code: 'INTEGRATION_CREDENTIALS_INVALID' });
    expect(requestJson).not.toHaveBeenCalled();
  });

  it('registers every webhook topic with the access token header', async () => {
    const { connector, requestJson } = setup(201);
    await connector.setupWebhooks(
      { shop: 'acme.myshopify.com', accessToken: 'shpat_1' },
      'https://api.example.com/api/v1/webhooks/integrations/shopify/int-1',
    );
    expect(requestJson).toHaveBeenCalledTimes(SHOPIFY_WEBHOOK_TOPICS.length);
    expect(requestJson).toHaveBeenCalledWith(
      'https://acme.myshopify.com/admin/api/2025-01/webhooks.json',
      {
        method: 'POST',
        headers: { 'X-Shopify-Access-Token': 'shpat_1' },
        body: {
          webhook: {
            topic: 'app/uninstalled',
            address: 'https://api.example.com/api/v1/webhooks/integrations/shopify/int-1',
            format: 'json',
          },
        },
        retries: 1,
      },
    );
  });

  it('treats 422 as already registered but fails on other errors', async () => {
    await expect(
      setup(422).connector.setupWebhooks({ shop: 'acme.myshopify.com', accessToken: 't' }, 'u'),
    ).resolves.toBeUndefined();
    await expect(
      setup(401).connector.setupWebhooks({ shop: 'acme.myshopify.com', accessToken: 't' }, 'u'),
    ).rejects.toMatchObject({ code: 'INTEGRATION_CREDENTIALS_INVALID' });
  });
});
