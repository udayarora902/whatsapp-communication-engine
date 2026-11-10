import { EVENTS } from '../src/common/events/event-names';
import { ContactsService } from '../src/modules/contacts/contacts.service';
import { InboundMessageListener } from '../src/modules/contacts/listeners/inbound-message.listener';
import { TestApp, TestTenant } from './utils/test-app';

describe('Contacts (e2e)', () => {
  const t = new TestApp();
  let tenant: TestTenant;

  beforeAll(async () => {
    await t.init();
    await t.resetDatabase();
    tenant = await t.createTenant({ email: 'contacts-owner@example.com' });
  });

  afterAll(async () => {
    await t.close();
  });

  const create = (body: Record<string, unknown>) =>
    t.http().post('/api/v1/contacts').set(tenant.headers).send(body);

  it('creates a contact with a normalized phone and rejects duplicates', async () => {
    const res = await create({
      phone: '98765 43210',
      firstName: 'Asha',
      lastName: 'Rao',
      email: 'asha@example.com',
    }).expect(201);
    expect(res.body.phoneE164).toBe('+919876543210');
    expect(res.body.waId).toBe('919876543210');
    expect(res.body.fullName).toBe('Asha Rao');

    const dup = await create({ phone: '+91 9876543210' }).expect(409);
    expect(dup.body.error.code).toBe('CONTACT_EXISTS');
    expect(dup.body.error.details.contactId).toBe(res.body.id);

    await create({ phone: 'abc' }).expect(422);
  });

  it('returns 404 for a contact from another tenant', async () => {
    const other = await t.createTenant();
    const mine = await create({ phone: '+919000000001' }).expect(201);
    await t.http().get(`/api/v1/contacts/${mine.body.id}`).set(other.headers).expect(404);
    await t.http().get(`/api/v1/contacts/${mine.body.id}`).set(tenant.headers).expect(200);
  });

  it('validates attributes against definitions on update', async () => {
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
    const contact = await create({ phone: '+919000000002', attributes: { plan: 'free' } }).expect(
      201,
    );
    const bad = await t
      .http()
      .patch(`/api/v1/contacts/${contact.body.id}`)
      .set(tenant.headers)
      .send({ attributes: { plan: 'gold', score: 'high' } })
      .expect(422);
    expect(bad.body.error.code).toBe('VALIDATION_FAILED');
    expect(bad.body.error.details.attributes).toEqual({
      plan: 'must be one of free, pro',
      score: 'must be a number',
    });
    const good = await t
      .http()
      .patch(`/api/v1/contacts/${contact.body.id}`)
      .set(tenant.headers)
      .send({ attributes: { score: 7 }, city: 'Pune' })
      .expect(200);
    expect(good.body.attributes).toEqual({ plan: 'free', score: 7 });
    expect(good.body.city).toBe('Pune');

    const filtered = await t
      .http()
      .get('/api/v1/contacts')
      .set(tenant.headers)
      .query({ attributeKey: 'score', attributeValue: '7' })
      .expect(200);
    expect(filtered.body.items.map((c: { id: string }) => c.id)).toEqual([contact.body.id]);
  });

  it('opts out a contact, suppresses the phone and blocks sends', async () => {
    const contact = await create({ phone: '+919000000003', optInStatus: 'OPTED_IN' }).expect(201);
    const res = await t
      .http()
      .post(`/api/v1/contacts/${contact.body.id}/opt-out`)
      .set(tenant.headers)
      .send({ source: 'agent', evidence: { ticket: 42 } })
      .expect(200);
    expect(res.body.optInStatus).toBe('OPTED_OUT');
    const contacts = t.app.get(ContactsService);
    expect(await contacts.isSuppressed(tenant.organizationId, '+919000000003')).toBe(true);
    const suppressions = await t
      .http()
      .get('/api/v1/contacts/suppressions')
      .set(tenant.headers)
      .expect(200);
    expect(suppressions.body.items.map((s: { phoneE164: string }) => s.phoneE164)).toContain(
      '+919000000003',
    );
    const consents = await t
      .http()
      .get(`/api/v1/contacts/${contact.body.id}/consents`)
      .set(tenant.headers)
      .expect(200);
    expect(consents.body[0]).toMatchObject({ status: 'OPTED_OUT', source: 'agent' });

    await t
      .http()
      .post(`/api/v1/contacts/${contact.body.id}/opt-in`)
      .set(tenant.headers)
      .send({ source: 'agent' })
      .expect(200);
    expect(await contacts.isSuppressed(tenant.organizationId, '+919000000003')).toBe(false);
  });

  it('opts out on inbound STOP keyword and refreshes activity timestamps', async () => {
    const contact = await create({ phone: '+919000000004', optInStatus: 'OPTED_IN' }).expect(201);
    const listener = t.app.get(InboundMessageListener);
    await listener.process({
      name: EVENTS.MESSAGE_RECEIVED,
      organizationId: tenant.organizationId,
      occurredAt: new Date().toISOString(),
      payload: { contactId: contact.body.id, text: 'Stop.', messageId: 'm1' },
    });
    const after = await t
      .http()
      .get(`/api/v1/contacts/${contact.body.id}`)
      .set(tenant.headers)
      .expect(200);
    expect(after.body.optInStatus).toBe('OPTED_OUT');
    expect(after.body.lastMessageAt).not.toBeNull();
    expect(after.body.recentConsents[0].source).toBe('whatsapp_keyword');
  });

  it('assigns tags and filters by them', async () => {
    const tag = await t
      .http()
      .post('/api/v1/tags')
      .set(tenant.headers)
      .send({ name: 'vip', color: '#FF0000' })
      .expect(201);
    const a = await create({ phone: '+919000000005' }).expect(201);
    await create({ phone: '+919000000006' }).expect(201);
    const assigned = await t
      .http()
      .post(`/api/v1/contacts/${a.body.id}/tags`)
      .set(tenant.headers)
      .send({ tagIds: [tag.body.id], tagNames: ['newsletter'] })
      .expect(201);
    expect(assigned.body.map((x: { name: string }) => x.name).sort()).toEqual([
      'newsletter',
      'vip',
    ]);
    const list = await t
      .http()
      .get('/api/v1/contacts')
      .set(tenant.headers)
      .query({ tagIds: tag.body.id })
      .expect(200);
    expect(list.body.items.map((c: { id: string }) => c.id)).toEqual([a.body.id]);
    expect(list.body.items[0].tags.map((x: { name: string }) => x.name).sort()).toEqual([
      'newsletter',
      'vip',
    ]);
    await t
      .http()
      .delete(`/api/v1/contacts/${a.body.id}/tags/${tag.body.id}`)
      .set(tenant.headers)
      .expect(204);
    const detail = await t
      .http()
      .get(`/api/v1/contacts/${a.body.id}`)
      .set(tenant.headers)
      .expect(200);
    expect(detail.body.tags.map((x: { name: string }) => x.name)).toEqual(['newsletter']);
  });

  it('lets an API key with contacts:read list but not create', async () => {
    const key = await t
      .http()
      .post('/api/v1/api-keys')
      .set(tenant.headers)
      .send({ name: 'ro', scopes: ['contacts:read'] })
      .expect(201);
    await t.http().get('/api/v1/contacts').set('x-api-key', key.body.secret).expect(200);
    const denied = await t
      .http()
      .post('/api/v1/contacts')
      .set('x-api-key', key.body.secret)
      .send({ phone: '+919000000099' })
      .expect(403);
    expect(denied.body.error.code).toBe('FORBIDDEN');
    const blocked = await t
      .http()
      .post('/api/v1/contacts/bulk')
      .set('x-api-key', key.body.secret)
      .send({ ids: [] })
      .expect(403);
    expect(blocked.body.error.code).toBe('API_KEY_NOT_ALLOWED');
  });
});
