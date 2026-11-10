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

describe('Contacts import, export, bulk and merge (e2e)', () => {
  const t = new TestApp();
  let tenant: TestTenant;

  beforeAll(async () => {
    await t.init();
    await t.resetDatabase();
    tenant = await t.createTenant({ email: 'contacts-io-owner@example.com' });
    await t
      .http()
      .post('/api/v1/contact-attributes')
      .set(tenant.headers)
      .send({ key: 'plan', label: 'Plan', type: 'ENUM', options: ['free', 'pro'] })
      .expect(201);
    await t
      .http()
      .post('/api/v1/contact-attributes')
      .set(tenant.headers)
      .send({ key: 'score', label: 'Score', type: 'NUMBER' })
      .expect(201);
  });

  afterAll(async () => {
    await t.close();
  });

  const create = (body: Record<string, unknown>) =>
    t.http().post('/api/v1/contacts').set(tenant.headers).send(body);

  it('imports a CSV through the processor and reports counts and errors', async () => {
    const csv = [
      'Phone,Name,Email,Plan',
      '+919000000010,Import One,one@example.com,pro',
      '9000000011,"Two, Import",two@example.com,free',
      'bad-phone,Three,,free',
      '+919000000010,Dup Of One,,pro',
      '+919000000012,Four,,gold',
    ].join('\r\n');
    const mapping = {
      columns: { Phone: 'phone', Name: 'fullName', Email: 'email', Plan: 'attr.plan' },
      tagNames: ['imported'],
      optInStatus: 'OPTED_IN',
    };
    const created = await t
      .http()
      .post('/api/v1/contacts/imports')
      .set(tenant.headers)
      .field('mapping', JSON.stringify(mapping))
      .attach('file', Buffer.from(csv), { filename: 'contacts.csv', contentType: 'text/csv' })
      .expect(201);
    expect(created.body.status).toBe('PENDING');

    // The worker process owns the BullMQ consumer; here the processor is built from the API
    // container's providers and invoked directly with a minimal job.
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
    const job = {
      data: { importId: created.body.id, organizationId: tenant.organizationId },
    } as Job<ContactImportJobData>;
    const summary = await processor.process(job);
    expect(summary).toMatchObject({
      totalRows: 5,
      importedRows: 2,
      failedRows: 2,
      status: 'COMPLETED',
    });

    const record = await t
      .http()
      .get(`/api/v1/contacts/imports/${created.body.id}`)
      .set(tenant.headers)
      .expect(200);
    expect(record.body.importedRows).toBe(2);
    expect(record.body.errors).toEqual([
      { row: 4, message: 'invalid phone number: bad-phone' },
      { row: 6, message: expect.stringContaining('plan must be one of free, pro') },
    ]);
    const two = await t
      .http()
      .get('/api/v1/contacts')
      .set(tenant.headers)
      .query({ search: '9000000011' })
      .expect(200);
    expect(two.body.items[0]).toMatchObject({
      fullName: 'Two, Import',
      optInStatus: 'OPTED_IN',
      attributes: { plan: 'free' },
    });
    expect(two.body.items[0].tags.map((x: { name: string }) => x.name)).toEqual(['imported']);

    const again = await processor.process(job);
    expect(again.status).toBe('COMPLETED');
    const list = await t.http().get('/api/v1/contacts/imports').set(tenant.headers).expect(200);
    expect(list.body.total).toBe(1);
  });

  it('exports contacts as CSV with attribute columns', async () => {
    const res = await t
      .http()
      .get('/api/v1/contacts/export')
      .set(tenant.headers)
      .query({ search: 'Import' })
      .buffer(true)
      .parse((response, callback) => {
        let data = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => (data += chunk));
        response.on('end', () => callback(null, data));
      })
      .expect(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toContain('attachment; filename="contacts-');
    const lines = (res.body as string).split('\r\n').filter((l) => l.length > 0);
    expect(lines[0]).toBe(
      'id,phoneE164,waId,email,firstName,lastName,fullName,externalId,source,locale,timezone,city,country,optInStatus,optedInAt,optedOutAt,lastSeenAt,lastMessageAt,lifetimeValue,orderCount,lastOrderId,lastOrderAt,createdAt,updatedAt,tags,attr.plan,attr.score',
    );
    expect(lines).toHaveLength(3);
    expect(lines.some((l) => l.includes('"Two, Import"') && l.includes(',imported,free,'))).toBe(
      true,
    );
  });

  it('bulk updates, merges and shows a timeline', async () => {
    const a = await create({ phone: '+919000000020', firstName: 'Primary' }).expect(201);
    const b = await create({
      phone: '+919000000021',
      email: 'secondary@example.com',
      externalId: 'ext-21',
    }).expect(201);
    const tag = await t
      .http()
      .post('/api/v1/tags')
      .set(tenant.headers)
      .send({ name: 'bulk' })
      .expect(201);
    const bulk = await t
      .http()
      .post('/api/v1/contacts/bulk')
      .set(tenant.headers)
      .send({
        ids: [a.body.id, b.body.id],
        addTagIds: [tag.body.id],
        setAttributes: { score: 3 },
        optInStatus: 'OPTED_IN',
      })
      .expect(200);
    expect(bulk.body).toMatchObject({
      matched: 2,
      tagsAdded: 2,
      attributesUpdated: 2,
      optInUpdated: 2,
    });
    await t
      .http()
      .post(`/api/v1/contacts/${b.body.id}/notes`)
      .set(tenant.headers)
      .send({ body: 'hello' })
      .expect(201);

    const merged = await t
      .http()
      .post('/api/v1/contacts/merge')
      .set(tenant.headers)
      .send({ primaryId: a.body.id, secondaryId: b.body.id })
      .expect(200);
    expect(merged.body.primary.email).toBe('secondary@example.com');
    expect(merged.body.primary.externalId).toBe('ext-21');
    expect(merged.body.moved.notes).toBe(1);
    await t
      .http()
      .get(`/api/v1/contacts/${b.body.id}`)
      .set(tenant.headers)
      .expect(200)
      .then((r) => expect(r.body.deletedAt).not.toBeNull());
    await t
      .http()
      .patch(`/api/v1/contacts/${b.body.id}`)
      .set(tenant.headers)
      .send({ city: 'x' })
      .expect(404);

    const timeline = await t
      .http()
      .get(`/api/v1/contacts/${a.body.id}/timeline`)
      .set(tenant.headers)
      .query({ limit: 2 })
      .expect(200);
    expect(timeline.body.items).toHaveLength(2);
    expect(timeline.body.nextCursor).not.toBeNull();
    const next = await t
      .http()
      .get(`/api/v1/contacts/${a.body.id}/timeline`)
      .set(tenant.headers)
      .query({ limit: 10, cursor: timeline.body.nextCursor })
      .expect(200);
    const types = [...timeline.body.items, ...next.body.items]
      .map((i: { type: string }) => i.type)
      .sort();
    expect(types).toEqual(['consent', 'consent', 'note', 'tag_assigned']);

    await t.http().delete(`/api/v1/contacts/${a.body.id}`).set(tenant.headers).expect(204);
    await t.http().post(`/api/v1/contacts/${a.body.id}/restore`).set(tenant.headers).expect(200);
  });
});
