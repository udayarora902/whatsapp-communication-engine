import { Job } from 'bullmq';
import { PrismaService } from '../src/infra/prisma/prisma.service';
import { StorageService } from '../src/infra/storage/storage.service';
import { BillingService } from '../src/modules/billing/billing.service';
import { UsageService } from '../src/modules/billing/usage.service';
import { ContactAttributesService } from '../src/modules/contacts/contact-attributes.service';
import { ContactImportJobData } from '../src/modules/contacts/contact-imports.service';
import { ContactsService } from '../src/modules/contacts/contacts.service';
import { ImportBatchWriter } from '../src/modules/contacts/import/import-batch-writer';
import { ContactImportProcessor } from '../src/modules/contacts/processors/contact-import.processor';
import { TagsService } from '../src/modules/contacts/tags.service';
import { TestApp, TestTenant } from './utils/test-app';

describe('Contacts plan limits and phone normalization (e2e)', () => {
  const t = new TestApp();

  beforeAll(async () => {
    await t.init();
    await t.resetDatabase();
  });

  afterAll(async () => {
    await t.close();
  });

  async function freeTenant(): Promise<TestTenant> {
    const tenant = await t.createTenant();
    await t
      .http()
      .post('/api/v1/billing/subscription/change')
      .set(tenant.headers)
      .send({ planKey: 'free', billingInterval: 'MONTHLY' })
      .expect(200);
    return tenant;
  }

  async function seed(organizationId: string, count: number, prefix: string) {
    await t.prisma.contact.createMany({
      data: Array.from({ length: count }, (_, i) => ({
        organizationId,
        phoneE164: `+91${prefix}${String(i).padStart(5, '0')}`,
      })),
    });
  }

  it('blocks the 501st contact on the free plan with 402', async () => {
    const tenant = await freeTenant();
    await seed(tenant.organizationId, 500, '70000');
    const res = await t
      .http()
      .post('/api/v1/contacts')
      .set(tenant.headers)
      .send({ phone: '+919812345601' })
      .expect(402);
    expect(res.body.error).toMatchObject({
      code: 'PLAN_LIMIT_EXCEEDED',
      details: { kind: 'contacts', limit: 500, currentCount: 500, planKey: 'free' },
    });
    const contacts = t.app.get(ContactsService);
    await expect(
      contacts.findOrCreateByPhone(tenant.organizationId, '+919812345602'),
    ).rejects.toMatchObject({ code: 'PLAN_LIMIT_EXCEEDED' });
    // Existing contacts are still found without counting against the limit.
    const existing = await contacts.findOrCreateByPhone(tenant.organizationId, '+917000000001');
    expect(existing.phoneE164).toBe('+917000000001');

    const victim = await t.prisma.contact.findFirstOrThrow({
      where: { organizationId: tenant.organizationId },
    });
    await t.http().delete(`/api/v1/contacts/${victim.id}`).set(tenant.headers).expect(204);
    await t
      .http()
      .post('/api/v1/contacts')
      .set(tenant.headers)
      .send({ phone: '+919812345603' })
      .expect(201);
    await t.http().post(`/api/v1/contacts/${victim.id}/restore`).set(tenant.headers).expect(402);
  });

  it('stops creating at the limit during CSV import and marks rows PLAN_LIMIT', async () => {
    const tenant = await freeTenant();
    await seed(tenant.organizationId, 498, '71000');
    const csv = [
      'Phone',
      '+917100000001',
      '+919800000101',
      '+919800000102',
      '+919800000103',
      '+919800000104',
    ].join('\n');
    const created = await t
      .http()
      .post('/api/v1/contacts/imports')
      .set(tenant.headers)
      .field('mapping', JSON.stringify({ columns: { Phone: 'phone' }, updateExisting: true }))
      .attach('file', Buffer.from(csv), { filename: 'c.csv', contentType: 'text/csv' })
      .expect(201);
    const processor = new ContactImportProcessor(
      t.app.get(PrismaService),
      t.app.get(StorageService),
      t.app.get(UsageService),
      t.app.get(ContactAttributesService),
      t.app.get(ContactsService),
      t.app.get(TagsService),
      t.app.get(ImportBatchWriter),
      t.app.get(BillingService),
    );
    const summary = await processor.process({
      data: { importId: created.body.id, organizationId: tenant.organizationId },
    } as Job<ContactImportJobData>);
    expect(summary).toMatchObject({ totalRows: 5, importedRows: 3, failedRows: 2 });
    const record = await t.prisma.contactImport.findUniqueOrThrow({
      where: { id: created.body.id },
    });
    expect(record.errors).toEqual([
      { row: 5, message: expect.stringMatching(/^PLAN_LIMIT/) },
      { row: 6, message: expect.stringMatching(/^PLAN_LIMIT/) },
    ]);
    expect(await t.prisma.contact.count({ where: { organizationId: tenant.organizationId } })).toBe(
      500,
    );
  });

  it('normalizes the 00 international prefix everywhere in contacts', async () => {
    const tenant = await t.createTenant();
    const res = await t
      .http()
      .post('/api/v1/contacts')
      .set(tenant.headers)
      .send({ phone: '0044 20 7946 0958' })
      .expect(201);
    expect(res.body.phoneE164).toBe('+442079460958');
    await t
      .http()
      .post('/api/v1/contacts')
      .set(tenant.headers)
      .send({ phone: '+44 20 7946 0958' })
      .expect(409);
    const found = await t
      .http()
      .get('/api/v1/contacts')
      .query({ search: '0044 2079' })
      .set(tenant.headers)
      .expect(200);
    expect(found.body.items.map((c: { id: string }) => c.id)).toEqual([res.body.id]);
  });
});
