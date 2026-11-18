import { ConfigService } from '@nestjs/config';
import { HttpClientService } from '../../../infra/http/http-client.service';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { ChannelCredentialsService } from '../../channels/channel-credentials.service';
import { CatalogSyncRetryableError, CatalogSyncTerminalError } from '../catalog.errors';
import { buildItemsBatchBody, buildMetaRequest, MetaProductInput } from './meta-batch.builder';
import { MetaCatalogApi } from './meta-catalog.api';

const base: MetaProductInput = {
  retailerId: 'SKU-1',
  title: 'Linen Shirt',
  description: null,
  availability: 'in stock',
  priceMinor: 199900,
  salePriceMinor: 149900,
  currency: 'INR',
  url: 'https://shop.example/p/1',
  imageUrl: 'https://cdn.example/1.jpg',
  brand: null,
  isActive: true,
  metaSyncedAt: null,
};

describe('buildMetaRequest', () => {
  it('creates never synced products with the full Meta field set', () => {
    expect(buildMetaRequest(base, 'Acme Store')).toEqual({
      method: 'CREATE',
      data: {
        id: 'SKU-1',
        title: 'Linen Shirt',
        description: 'Linen Shirt',
        availability: 'in stock',
        condition: 'new',
        price: '1999.00 INR',
        sale_price: '1499.00 INR',
        link: 'https://shop.example/p/1',
        image_link: 'https://cdn.example/1.jpg',
        brand: 'Acme Store',
      },
    });
  });

  it('updates synced products and deletes inactive synced ones', () => {
    const synced = { ...base, metaSyncedAt: new Date(), salePriceMinor: null, brand: 'Acme' };
    const update = buildMetaRequest(synced, 'x');
    expect(update?.method).toBe('UPDATE');
    expect(update?.data.sale_price).toBeUndefined();
    expect(update?.data.brand).toBe('Acme');
    expect(buildMetaRequest({ ...synced, isActive: false }, 'x')).toEqual({
      method: 'DELETE',
      data: { id: 'SKU-1' },
    });
    expect(buildMetaRequest({ ...base, isActive: false }, 'x')).toBeNull();
  });

  it('refuses batches above the Meta limit', () => {
    const request = buildMetaRequest(base, 'x')!;
    expect(buildItemsBatchBody([request]).item_type).toBe('PRODUCT_ITEM');
    expect(() => buildItemsBatchBody(Array.from({ length: 1001 }, () => request))).toThrow();
  });
});

describe('MetaCatalogApi', () => {
  function setup(response: { status: number; body: unknown }) {
    const requestJson = jest.fn().mockResolvedValue({ ...response, headers: {}, rawBody: '' });
    const config = { get: () => 'v22.0' } as unknown as ConfigService;
    const api = new MetaCatalogApi(
      { requestJson } as unknown as HttpClientService,
      {} as PrismaService,
      {} as ChannelCredentialsService,
      config,
    );
    return { api, requestJson };
  }

  it('posts items_batch with the PRODUCT_ITEM body and bearer token', async () => {
    const { api, requestJson } = setup({ status: 200, body: { handles: ['h1'] } });
    const requests = [buildMetaRequest(base, 'Acme')!];
    await expect(api.itemsBatch('EAAG-token', '123456789', requests)).resolves.toEqual(['h1']);
    const [url, options] = requestJson.mock.calls[0];
    expect(url).toBe('https://graph.facebook.com/v22.0/123456789/items_batch');
    expect(options).toMatchObject({
      method: 'POST',
      headers: { authorization: 'Bearer EAAG-token' },
      body: { item_type: 'PRODUCT_ITEM', requests },
    });
  });

  it('reads per item errors from check_batch_request_status', async () => {
    const { api, requestJson } = setup({
      status: 200,
      body: {
        data: [
          {
            status: 'finished',
            errors_total_count: 1,
            errors: [{ line: 0, id: 'SKU-1', message: 'Invalid image_link' }],
          },
        ],
      },
    });
    await expect(api.batchStatus('t', '123456789', 'h/1')).resolves.toEqual({
      status: 'finished',
      errors: [{ id: 'SKU-1', message: 'Invalid image_link' }],
      errorsTotal: 1,
    });
    expect(requestJson.mock.calls[0][0]).toBe(
      'https://graph.facebook.com/v22.0/123456789/check_batch_request_status?handle=h%2F1',
    );
  });

  it('classifies Meta failures', async () => {
    await expect(
      setup({ status: 400, body: { error: { code: 100 } } }).api.itemsBatch('t', '1', []),
    ).rejects.toBeInstanceOf(CatalogSyncTerminalError);
    await expect(
      setup({ status: 400, body: { error: { code: 4 } } }).api.itemsBatch('t', '1', []),
    ).rejects.toBeInstanceOf(CatalogSyncRetryableError);
    await expect(
      setup({ status: 503, body: {} }).api.itemsBatch('t', '1', []),
    ).rejects.toBeInstanceOf(CatalogSyncRetryableError);
  });
});
