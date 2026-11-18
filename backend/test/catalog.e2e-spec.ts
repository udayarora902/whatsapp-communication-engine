import { DomainEventPublisher } from '../src/common/events/domain-event.publisher';
import { CatalogService } from '../src/modules/catalog/catalog.service';
import { CatalogSyncCron } from '../src/modules/catalog/catalog-sync.cron';
import { SHOPIFY_PRODUCT_DELETED_EVENT } from '../src/modules/catalog/catalog.contracts';
import {
  CatalogHarness,
  META_CATALOG_ID,
  PHONE_NUMBER_ID,
  shopifyProduct,
} from './catalog.harness';
import { TestTenant } from './utils/test-app';

describe('Product catalog (e2e)', () => {
  const h = new CatalogHarness();
  const t = h.t;
  let tenant: TestTenant;
  let other: TestTenant;
  let shopifyCatalogId: string;

  beforeAll(async () => {
    await h.init();
    tenant = await t.createTenant();
    other = await t.createTenant();
  });

  afterAll(async () => {
    await t.close();
  });

  const api = () => t.http();
  const products = (catalogId: string, query = '') =>
    api().get(`/api/v1/catalogs/${catalogId}/products?pageSize=50${query}`).set(tenant.headers);

  it('creates a SHOPIFY catalog only for a connected Shopify integration of the organization', async () => {
    const broken = await h.shopifyIntegration(tenant.organizationId, 'ERROR');
    await api()
      .post('/api/v1/catalogs')
      .set(tenant.headers)
      .send({ name: 'Shop', source: 'SHOPIFY', integrationId: broken.id })
      .expect(422);
    const foreign = await h.shopifyIntegration(other.organizationId);
    await api()
      .post('/api/v1/catalogs')
      .set(tenant.headers)
      .send({ name: 'Shop', source: 'SHOPIFY', integrationId: foreign.id })
      .expect(404);
    const integration = await h.shopifyIntegration(tenant.organizationId);
    const res = await api()
      .post('/api/v1/catalogs')
      .set(tenant.headers)
      .send({ name: 'Shop', source: 'SHOPIFY', integrationId: integration.id })
      .expect(201);
    expect(res.body).toMatchObject({ source: 'SHOPIFY', currency: 'INR', productCount: 0 });
    shopifyCatalogId = res.body.id;
  });

  it('imports Shopify products page by page and deactivates removed ones on the next sync', async () => {
    h.http.products = [
      shopifyProduct(1, [
        ['TEE-S', '499.00'],
        [null, '549.50'],
      ]),
      shopifyProduct(2, [['MUG', '299.00']]),
      shopifyProduct(3, [['CAP', '199.00']], { status: 'DRAFT' }),
    ];
    const queued = await api()
      .post(`/api/v1/catalogs/${shopifyCatalogId}/sync`)
      .set(tenant.headers)
      .expect(202);
    expect(queued.body.jobId).toMatch(new RegExp(`^catalog:${shopifyCatalogId}:shopify-\\d+$`));
    await expect(h.runJob(queued.body.jobId)).resolves.toEqual({ upserted: 4, deactivated: 0 });
    const graphqlCalls = h.http.calls.filter((c) => c.url.includes('/graphql.json'));
    expect(graphqlCalls).toHaveLength(2);
    expect(graphqlCalls[0].options.headers).toEqual({ 'X-Shopify-Access-Token': 'shpat_test' });

    const list = await products(shopifyCatalogId).expect(200);
    expect(list.body.total).toBe(4);
    const byId = Object.fromEntries(
      list.body.items.map((p: { retailerId: string }) => [p.retailerId, p]),
    );
    expect(byId['TEE-S']).toMatchObject({
      externalId: '1/10',
      priceMinor: 49900,
      description: 'About 1',
      url: 'https://catalog-shop.myshopify.com/products/product-1',
      availability: 'in stock',
      isActive: true,
    });
    expect(byId['11']).toMatchObject({ priceMinor: 54950 });
    expect(byId.CAP.isActive).toBe(false);
    const catalog = await api().get(`/api/v1/catalogs/${shopifyCatalogId}`).set(tenant.headers);
    expect(catalog.body).toMatchObject({ syncStatus: 'SHOPIFY_SYNCED', syncError: null });
    expect(catalog.body.lastSyncedAt).not.toBeNull();

    h.http.products = [shopifyProduct(1, [['TEE-S', '459.00']])];
    const second = await api()
      .post(`/api/v1/catalogs/${shopifyCatalogId}/sync`)
      .set(tenant.headers);
    await expect(h.runJob(second.body.jobId)).resolves.toEqual({ upserted: 1, deactivated: 2 });
    const active = await products(shopifyCatalogId, '&isActive=true').expect(200);
    expect(active.body.items.map((p: { retailerId: string }) => p.retailerId)).toEqual(['TEE-S']);
    expect(active.body.items[0].priceMinor).toBe(45900);
  });

  it('keeps synced products read only except isActive', async () => {
    const list = await products(shopifyCatalogId, '&search=tee-s').expect(200);
    const id = list.body.items[0].id;
    const path = `/api/v1/catalogs/${shopifyCatalogId}/products/${id}`;
    const blocked = await api().patch(path).set(tenant.headers).send({ title: 'X' }).expect(409);
    expect(blocked.body.error.code).toBe('CATALOG_READ_ONLY');
    await api().patch(path).set(tenant.headers).send({ isActive: false }).expect(200);
    await api().patch(path).set(tenant.headers).send({ isActive: true }).expect(200);
    await api().delete(path).set(tenant.headers).expect(409);
  });

  it('rejects cross tenant access to a synced catalog', async () => {
    await api().get(`/api/v1/catalogs/${shopifyCatalogId}`).set(other.headers).expect(404);
    await api().post(`/api/v1/catalogs/${shopifyCatalogId}/sync`).set(other.headers).expect(404);
  });

  it('resyncs a single product when the integrations domain reports a deletion', async () => {
    const integrationId = (
      await t.prisma.productCatalog.findUniqueOrThrow({ where: { id: shopifyCatalogId } })
    ).integrationId as string;
    h.http.products = [];
    await t.app
      .get(DomainEventPublisher)
      .publishAsync(SHOPIFY_PRODUCT_DELETED_EVENT, tenant.organizationId, {
        integrationId,
        organizationId: tenant.organizationId,
        productId: 1,
      });
    const [job] = await h.queue.getJobs(['waiting']);
    expect(job.name).toBe('shopify-product');
    expect(job.id).toMatch(new RegExp(`^catalog:${shopifyCatalogId}:product-1-\\d+$`));
    await expect(h.runJob(job.id as string)).resolves.toEqual({ upserted: 0, deactivated: 1 });
    const active = await products(shopifyCatalogId, '&isActive=true').expect(200);
    expect(active.body.total).toBe(0);
  });

  it('queues every linked SHOPIFY catalog from the nightly cron', async () => {
    await expect(t.app.get(CatalogSyncCron).enqueueAll()).resolves.toBe(1);
    const [job] = await h.queue.getJobs(['waiting']);
    expect(job.name).toBe('shopify-full');
    await job.remove();
  });

  it('links a Meta catalog and pushes products with items_batch', async () => {
    h.http.products = [
      shopifyProduct(1, [['TEE-S', '459.00']]),
      shopifyProduct(4, [['BAG', '1999.00']]),
    ];
    const sync = await api().post(`/api/v1/catalogs/${shopifyCatalogId}/sync`).set(tenant.headers);
    await h.runJob(sync.body.jobId);
    await api()
      .post(`/api/v1/catalogs/${shopifyCatalogId}/meta-sync`)
      .set(tenant.headers)
      .expect(409);
    const channel = await h.metaChannel(tenant.organizationId);
    const link = `/api/v1/catalogs/${shopifyCatalogId}/meta-link`;
    await api()
      .put(link)
      .set(tenant.headers)
      .send({ channelId: channel.id, metaCatalogId: '99999999' })
      .expect(422);
    const linked = await api()
      .put(link)
      .set(tenant.headers)
      .send({ channelId: channel.id, metaCatalogId: META_CATALOG_ID })
      .expect(200);
    expect(linked.body).toMatchObject({ channelId: channel.id, metaCatalogId: META_CATALOG_ID });

    const queued = await api()
      .post(`/api/v1/catalogs/${shopifyCatalogId}/meta-sync`)
      .set(tenant.headers)
      .send({ isCartEnabled: false })
      .expect(202);
    await expect(h.runJob(queued.body.jobId)).resolves.toMatchObject({ upserted: 2, failed: 0 });
    const settings = h.http.metaCalls(`${PHONE_NUMBER_ID}/whatsapp_commerce_settings`);
    expect(settings[0].url).toContain('is_catalog_visible=true&is_cart_enabled=false');
    const [batch] = h.http.metaCalls('/items_batch');
    expect(batch.options.headers).toEqual({ authorization: 'Bearer EAAG-test' });
    const body = batch.options.body as {
      item_type: string;
      requests: Array<{ method: string; data: Record<string, string> }>;
    };
    expect(body.item_type).toBe('PRODUCT_ITEM');
    expect(body.requests).toHaveLength(2);
    expect(body.requests.find((r) => r.data.id === 'BAG')).toEqual({
      method: 'CREATE',
      data: {
        id: 'BAG',
        title: 'Product 4 - V0',
        description: 'About 4',
        availability: 'in stock',
        condition: 'new',
        price: '1999.00 INR',
        brand: 'Acme',
        link: 'https://catalog-shop.myshopify.com/products/product-4',
        image_link: 'https://cdn.shopify.com/4.jpg',
      },
    });
    const synced = await t.prisma.product.count({
      where: { catalogId: shopifyCatalogId, metaSyncedAt: { not: null } },
    });
    expect(synced).toBe(2);

    h.http.products = [shopifyProduct(4, [['BAG', '1899.00']])];
    const resync = await api()
      .post(`/api/v1/catalogs/${shopifyCatalogId}/sync`)
      .set(tenant.headers);
    await h.runJob(resync.body.jobId);
    h.http.metaItemErrors = [{ id: 'BAG', message: 'Image could not be downloaded' }];
    const again = await api()
      .post(`/api/v1/catalogs/${shopifyCatalogId}/meta-sync`)
      .set(tenant.headers);
    await expect(h.runJob(again.body.jobId)).resolves.toMatchObject({ deleted: 1, failed: 1 });
    const second = h.http.metaCalls('/items_batch')[1].options.body as typeof body;
    expect(second.requests.map((r) => `${r.method}:${r.data.id}`).sort()).toEqual([
      'DELETE:TEE-S',
      'UPDATE:BAG',
    ]);
    const catalog = await api().get(`/api/v1/catalogs/${shopifyCatalogId}`).set(tenant.headers);
    expect(catalog.body).toMatchObject({ syncStatus: 'META_PARTIAL' });
    expect(catalog.body.syncError).toContain('BAG: Image could not be downloaded');
    expect(catalog.body.lastMetaSyncAt).not.toBeNull();
    h.http.metaItemErrors = [];
    const lookup = await t.app
      .get(CatalogService)
      .getForMessaging(tenant.organizationId, shopifyCatalogId, ['BAG']);
    expect(lookup).toMatchObject({
      metaCatalogId: META_CATALOG_ID,
      products: [{ priceMinor: 189900 }],
    });
  });

  it('soft deletes a linked SHOPIFY catalog first, then removes it', async () => {
    const soft = await api()
      .delete(`/api/v1/catalogs/${shopifyCatalogId}`)
      .set(tenant.headers)
      .expect(200);
    expect(soft.body).toEqual({ deleted: false });
    const row = await t.prisma.productCatalog.findUniqueOrThrow({
      where: { id: shopifyCatalogId },
    });
    expect(row).toMatchObject({ integrationId: null, metaCatalogId: null, syncStatus: 'UNLINKED' });
    await api().post(`/api/v1/catalogs/${shopifyCatalogId}/sync`).set(tenant.headers).expect(409);
    const hard = await api()
      .delete(`/api/v1/catalogs/${shopifyCatalogId}`)
      .set(tenant.headers)
      .expect(200);
    expect(hard.body).toEqual({ deleted: true });
    expect(await t.prisma.product.count({ where: { catalogId: shopifyCatalogId } })).toBe(0);
  });
});
