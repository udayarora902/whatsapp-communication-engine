import { NotFoundDomainError } from '../src/common/errors/domain.errors';
import { CatalogService } from '../src/modules/catalog/catalog.service';
import { CatalogHarness } from './catalog.harness';
import { bearer, inviteAndAccept, register } from './utils/security-helpers';
import { TestTenant } from './utils/test-app';

describe('Manual product catalogs (e2e)', () => {
  const h = new CatalogHarness();
  const t = h.t;
  let tenant: TestTenant;
  let other: TestTenant;
  let manualCatalogId: string;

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

  it('manages MANUAL catalogs with CRUD, filters and bulk upsert', async () => {
    const created = await api()
      .post('/api/v1/catalogs')
      .set(tenant.headers)
      .send({ name: 'Manual', source: 'MANUAL' })
      .expect(201);
    manualCatalogId = created.body.id;
    const base = `/api/v1/catalogs/${manualCatalogId}/products`;
    const one = await api()
      .post(base)
      .set(tenant.headers)
      .send({ retailerId: 'M-1', title: 'Notebook', priceMinor: 25000, salePriceMinor: 20000 })
      .expect(201);
    await api()
      .post(base)
      .set(tenant.headers)
      .send({ retailerId: 'M-1', title: 'Dup', priceMinor: 1 })
      .expect(409);
    await api()
      .post(base)
      .set(tenant.headers)
      .send({ retailerId: 'M-2', title: 'Bad', priceMinor: 5, salePriceMinor: 9 })
      .expect(422);
    const bulkItems = Array.from({ length: 30 }, (_, i) => ({
      retailerId: `B-${i}`,
      title: `Pen ${i}`,
      priceMinor: 1000 + i * 100,
      availability: i % 2 === 0 ? 'in stock' : 'out of stock',
    }));
    bulkItems.push({
      retailerId: 'M-1',
      title: 'Notebook v2',
      priceMinor: 26000,
      availability: 'in stock',
    });
    const bulk = await api()
      .post(`${base}/bulk`)
      .set(tenant.headers)
      .send({ products: bulkItems })
      .expect(200);
    expect(bulk.body).toEqual({ created: 30, updated: 1 });
    await api()
      .post(`${base}/bulk`)
      .set(tenant.headers)
      .send({ products: [bulkItems[0], bulkItems[0]] })
      .expect(422);
    const tooMany = Array.from({ length: 1001 }, (_, i) => ({
      retailerId: `X-${i}`,
      title: 'x',
      priceMinor: 1,
    }));
    await api().post(`${base}/bulk`).set(tenant.headers).send({ products: tooMany }).expect(400);

    const filtered = await products(
      manualCatalogId,
      '&availability=out%20of%20stock&minPriceMinor=2000&maxPriceMinor=3000',
    );
    expect(filtered.body.items.map((p: { retailerId: string }) => p.retailerId).sort()).toEqual([
      'B-11',
      'B-13',
      'B-15',
      'B-17',
      'B-19',
    ]);
    const updated = await api()
      .patch(`${base}/${one.body.id}`)
      .set(tenant.headers)
      .send({ title: 'Notebook v3' })
      .expect(200);
    expect(updated.body).toMatchObject({ title: 'Notebook v3', priceMinor: 26000 });
    await api().delete(`${base}/${one.body.id}`).set(tenant.headers).expect(204);
    await api().get(`${base}/${one.body.id}`).set(tenant.headers).expect(404);
  });

  it('resolves products for messaging in the requested order with cache invalidation', async () => {
    const lookup = t.app.get(CatalogService);
    const result = await lookup.getForMessaging(tenant.organizationId, manualCatalogId, [
      'B-2',
      'B-0',
    ]);
    expect(result.products.map((p) => [p.retailerId, p.priceMinor])).toEqual([
      ['B-2', 1200],
      ['B-0', 1000],
    ]);
    const missing = await lookup
      .getForMessaging(tenant.organizationId, manualCatalogId, ['B-0', 'NOPE'])
      .catch((e) => e);
    expect(missing.code).toBe('PRODUCTS_NOT_FOUND');
    expect(missing.details).toEqual({ missingRetailerIds: ['NOPE'] });
    await expect(
      lookup.getForMessaging(other.organizationId, manualCatalogId, ['B-0']),
    ).rejects.toBeInstanceOf(NotFoundDomainError);
    await api()
      .post(`/api/v1/catalogs/${manualCatalogId}/products/bulk`)
      .set(tenant.headers)
      .send({ products: [{ retailerId: 'B-2', title: 'Pen 2', priceMinor: 1500 }] })
      .expect(200);
    const fresh = await lookup.getForMessaging(tenant.organizationId, manualCatalogId, [
      'B-2',
      'B-0',
    ]);
    expect(fresh.products[0].priceMinor).toBe(1500);
  });

  it('enforces permissions, API key scopes and tenant isolation', async () => {
    const member = await register(t, 'catalog-viewer@example.com');
    await inviteAndAccept(
      t,
      tenant.headers,
      'catalog-viewer@example.com',
      member.accessToken,
      'read_only',
    );
    const viewer = { ...bearer(member.accessToken), 'x-organization-id': tenant.organizationId };
    await api().get('/api/v1/catalogs').set(viewer).expect(200);
    await api()
      .post('/api/v1/catalogs')
      .set(viewer)
      .send({ name: 'X', source: 'MANUAL' })
      .expect(403);

    const key = await api()
      .post('/api/v1/api-keys')
      .set(tenant.headers)
      .send({ name: 'shop', scopes: ['catalog:read'] })
      .expect(201);
    const listed = await api()
      .get('/api/v1/catalogs')
      .set('x-api-key', key.body.secret)
      .expect(200);
    expect(listed.body.total).toBe(1);
    await products(manualCatalogId).set('x-api-key', key.body.secret).expect(200);
    await api()
      .post('/api/v1/catalogs')
      .set('x-api-key', key.body.secret)
      .send({ name: 'X', source: 'MANUAL' })
      .expect(403);

    await api().get(`/api/v1/catalogs/${manualCatalogId}`).set(other.headers).expect(404);
    await api().get(`/api/v1/catalogs/${manualCatalogId}/products`).set(other.headers).expect(404);
    await api().delete(`/api/v1/catalogs/${manualCatalogId}`).set(other.headers).expect(404);
    await api()
      .post(`/api/v1/catalogs/${manualCatalogId}/meta-sync`)
      .set(other.headers)
      .expect(404);
  });

  it('hard deletes a MANUAL catalog with its products', async () => {
    const hard = await api()
      .delete(`/api/v1/catalogs/${manualCatalogId}`)
      .set(tenant.headers)
      .expect(200);
    expect(hard.body).toEqual({ deleted: true });
    expect(await t.prisma.product.count({ where: { catalogId: manualCatalogId } })).toBe(0);
    await api().get(`/api/v1/catalogs/${manualCatalogId}`).set(tenant.headers).expect(404);
  });
});
