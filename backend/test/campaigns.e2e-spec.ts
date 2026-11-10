import { EVENTS } from '../src/common/events/event-names';
import { batchJobId } from '../src/modules/campaigns/campaigns.contracts';
import { CampaignsHarness, fakeMessaging } from './campaigns.harness';

describe('Campaigns (e2e)', () => {
  const h = new CampaignsHarness();
  const t = h.t;
  let tenant: CampaignsHarness['tenant'];
  let channelId: string;
  let events: CampaignsHarness['events'];
  let batchQueue: CampaignsHarness['batchQueue'];
  const { createContacts, createCampaign, start, runBatch, recipients, campaign } = h;

  beforeAll(async () => {
    await h.init();
    ({ tenant, channelId, events, batchQueue } = h);
  });

  afterAll(() => t.close());
  beforeEach(() => h.resetFakes());

  it('creates, previews, test sends and runs a campaign end to end', async () => {
    const contacts = await createContacts(5, [{}, {}, {}, { optInStatus: 'OPTED_OUT' }, {}]);
    await t.prisma.suppressionEntry.create({
      data: {
        organizationId: tenant.organizationId,
        phoneE164: contacts[4].phoneE164,
        reason: 'complaint',
      },
    });
    const created = await createCampaign(contacts.map((c) => c.id));
    expect(created.status).toBe('DRAFT');

    const list = await t
      .http()
      .get('/api/v1/campaigns?status=DRAFT')
      .set(tenant.headers)
      .expect(200);
    expect(list.body.items.map((c: { id: string }) => c.id)).toContain(created.id);
    const preview = await t
      .http()
      .post(`/api/v1/campaigns/${created.id}/preview`)
      .set(tenant.headers)
      .send({})
      .expect(200);
    expect(preview.body.estimatedRecipients).toBe(5);
    expect(preview.body.samples[0].body).toBe(`Hi ${contacts[0].firstName}`);
    await t
      .http()
      .post(`/api/v1/campaigns/${created.id}/test`)
      .set(tenant.headers)
      .send({ contactId: contacts[0].id })
      .expect(200);
    expect(fakeMessaging.calls).toHaveLength(1);
    expect(fakeMessaging.calls[0].idempotencyKey).toMatch(
      new RegExp(`^campaign-test:${created.id}:`),
    );
    expect(fakeMessaging.calls[0].skipConsentCheck).toBe(false);
    fakeMessaging.calls = [];

    await start(created.id);
    const running = await campaign(created.id);
    expect(running.status).toBe('RUNNING');
    expect(running.totalRecipients).toBe(5);
    const rows = await recipients(created.id);
    expect(rows.filter((r) => r.status === 'PENDING')).toHaveLength(3);
    expect(rows.find((r) => r.contactId === contacts[3].id)?.skippedReason).toBe('opted_out');
    expect(rows.find((r) => r.contactId === contacts[4].id)?.skippedReason).toBe('suppressed');
    expect(rows.find((r) => r.contactId === contacts[0].id)?.variables).toEqual({
      body: `Hi ${contacts[0].firstName}`,
    });

    // Chunks of two produce batches 0 and 1 with eligible recipients and batch 2 with none.
    await runBatch(created.id, batchJobId(created.id, 0));
    const second = await runBatch(created.id, batchJobId(created.id, 1));
    expect(second.opts.delay).toBeGreaterThan(0);
    expect(await batchQueue.getJob(batchJobId(created.id, 2))).toBeUndefined();

    expect(fakeMessaging.calls).toHaveLength(3);
    expect(fakeMessaging.calls.map((c) => c.idempotencyKey).sort()).toEqual(
      contacts
        .slice(0, 3)
        .map((c) => `campaign:${created.id}:${c.id}`)
        .sort(),
    );
    expect(
      fakeMessaging.calls.every((c) => c.campaignId === created.id && c.senderType === 'SYSTEM'),
    ).toBe(true);
    const queued = (await recipients(created.id)).filter((r) => r.status === 'QUEUED');
    expect(queued).toHaveLength(3);
    expect(queued.every((r) => r.messageId && r.queuedAt)).toBe(true);
    expect((await campaign(created.id)).status).toBe('COMPLETED');

    // Delivery events move recipients forward but never backwards; a reply is attributed.
    const target = queued[0];
    const base = { messageId: target.messageId as string, contactId: target.contactId };
    await events.publishAsync(EVENTS.MESSAGE_STATUS_UPDATED, tenant.organizationId, {
      ...base,
      status: 'DELIVERED',
    });
    await events.publishAsync(EVENTS.MESSAGE_SENT, tenant.organizationId, base);
    let refreshed = await t.prisma.campaignRecipient.findUniqueOrThrow({
      where: { id: target.id },
    });
    expect(refreshed.status).toBe('DELIVERED');
    expect(refreshed.deliveredAt).toBeTruthy();
    await events.publishAsync(EVENTS.MESSAGE_RECEIVED, tenant.organizationId, {
      contactId: target.contactId,
    });
    refreshed = await t.prisma.campaignRecipient.findUniqueOrThrow({ where: { id: target.id } });
    expect(refreshed.status).toBe('REPLIED');
    await events.publishAsync(EVENTS.ORDER_CREATED, tenant.organizationId, {
      contactId: target.contactId,
      orderId: 'ord-1',
      amount: 250.5,
      currency: 'INR',
    });
    await events.publishAsync(EVENTS.ORDER_CREATED, tenant.organizationId, {
      contactId: target.contactId,
      orderId: 'ord-1',
      amount: 250.5,
    });

    const stats = await t
      .http()
      .get(`/api/v1/campaigns/${created.id}/stats`)
      .set(tenant.headers)
      .expect(200);
    expect(stats.body.stats).toMatchObject({
      queued: 2,
      delivered: 1,
      replied: 1,
      skipped: 2,
      pending: 0,
      attributedRevenue: 250.5,
      attributedOrders: 1,
    });
    const page = await t
      .http()
      .get(`/api/v1/campaigns/${created.id}/recipients?status=SKIPPED`)
      .set(tenant.headers)
      .expect(200);
    expect(page.body.total).toBe(2);
  });

  it('pauses between batches, resumes, and records terminal messaging errors per recipient', async () => {
    const contacts = await createContacts(4);
    fakeMessaging.failPhones.add(contacts[0].phoneE164);
    const created = await createCampaign(contacts.map((c) => c.id));
    await start(created.id);
    await runBatch(created.id, batchJobId(created.id, 0));
    const first = await recipients(created.id);
    expect(first.find((r) => r.contactId === contacts[0].id)).toMatchObject({
      status: 'FAILED',
      errorCode: 'CONSENT_REQUIRED',
    });
    expect(first.find((r) => r.contactId === contacts[1].id)?.status).toBe('QUEUED');

    await t.http().post(`/api/v1/campaigns/${created.id}/pause`).set(tenant.headers).expect(200);
    await runBatch(created.id, batchJobId(created.id, 1));
    expect(fakeMessaging.calls).toHaveLength(1);
    expect((await recipients(created.id)).filter((r) => r.status === 'PENDING')).toHaveLength(2);
    const waiting = await batchQueue.getJob(batchJobId(created.id, 1, 'wait-1'));
    expect(waiting?.opts.delay).toBe(30_000);

    await t.http().post(`/api/v1/campaigns/${created.id}/resume`).set(tenant.headers).expect(200);
    await runBatch(created.id, batchJobId(created.id, 1, 'wait-1'));
    expect(fakeMessaging.calls).toHaveLength(3);
    expect((await campaign(created.id)).status).toBe('COMPLETED');
  });

  it('cancels a running campaign and skips the remaining recipients', async () => {
    const contacts = await createContacts(4);
    const created = await createCampaign(contacts.map((c) => c.id));
    await start(created.id);
    await runBatch(created.id, batchJobId(created.id, 0));
    await t.http().post(`/api/v1/campaigns/${created.id}/cancel`).set(tenant.headers).expect(200);
    await runBatch(created.id, batchJobId(created.id, 1));
    expect(fakeMessaging.calls).toHaveLength(2);
    const rows = await recipients(created.id);
    expect(
      rows.filter((r) => r.status === 'SKIPPED' && r.skippedReason === 'cancelled'),
    ).toHaveLength(2);
    expect((await campaign(created.id)).status).toBe('CANCELLED');
    const res = await t
      .http()
      .post(`/api/v1/campaigns/${created.id}/resume`)
      .set(tenant.headers)
      .expect(409);
    expect(res.body.error.code).toBe('INVALID_STATE');
  });

  it('enforces the approval flow and self approval setting', async () => {
    const contacts = await createContacts(1);
    const created = await createCampaign([contacts[0].id], { requiresApproval: true });
    await t.http().post(`/api/v1/campaigns/${created.id}/start`).set(tenant.headers).expect(409);
    await t.http().post(`/api/v1/campaigns/${created.id}/submit`).set(tenant.headers).expect(200);
    const forbidden = await t
      .http()
      .post(`/api/v1/campaigns/${created.id}/approve`)
      .set(tenant.headers)
      .expect(403);
    expect(forbidden.body.error.code).toBe('FORBIDDEN');
    await t.prisma.organization.update({
      where: { id: tenant.organizationId },
      data: { settings: { allowSelfApproval: true } },
    });
    const approved = await t
      .http()
      .post(`/api/v1/campaigns/${created.id}/approve`)
      .set(tenant.headers)
      .expect(200);
    expect(approved.body.status).toBe('DRAFT');
    expect(approved.body.approvedAt).toBeTruthy();
    const audit = await t.prisma.auditLog.findMany({
      where: { resourceId: created.id, action: { startsWith: 'campaign.' } },
    });
    expect(audit.map((a) => a.action)).toEqual(
      expect.arrayContaining(['campaign.created', 'campaign.submitted', 'campaign.approved']),
    );
  });

  it('validates channel and template rules and rejects edits in the wrong state', async () => {
    const disconnected = await t.prisma.channel.create({
      data: {
        organizationId: tenant.organizationId,
        type: 'WHATSAPP',
        provider: 'MOCK',
        name: 'Down',
        status: 'DISCONNECTED',
      },
    });
    const bad = await t
      .http()
      .post('/api/v1/campaigns')
      .set(tenant.headers)
      .send({ name: 'x', channelId: disconnected.id })
      .expect(422);
    expect(bad.body.error.code).toBe('VALIDATION_FAILED');
    await t
      .http()
      .post('/api/v1/campaigns')
      .set(tenant.headers)
      .send({ name: 'x', channelId, throttlePerSecond: 500 })
      .expect(400);
    const created = await createCampaign([]);
    await t.http().post(`/api/v1/campaigns/${created.id}/pause`).set(tenant.headers).expect(409);
    await t
      .http()
      .patch(`/api/v1/campaigns/${created.id}`)
      .set(tenant.headers)
      .send({ name: 'Renamed' })
      .expect(200);
    await t.http().post(`/api/v1/campaigns/${created.id}/start`).set(tenant.headers).expect(200);
    await t
      .http()
      .patch(`/api/v1/campaigns/${created.id}`)
      .set(tenant.headers)
      .send({ name: 'Nope' })
      .expect(409);
    await t.http().delete(`/api/v1/campaigns/${created.id}`).set(tenant.headers).expect(409);
  });

  it('isolates tenants and scopes API keys', async () => {
    const other = await t.createTenant();
    const created = await createCampaign([]);
    await t.http().get(`/api/v1/campaigns/${created.id}`).set(other.headers).expect(404);
    await t
      .http()
      .patch(`/api/v1/campaigns/${created.id}`)
      .set(other.headers)
      .send({ name: 'x' })
      .expect(404);
    const key = await t
      .http()
      .post('/api/v1/api-keys')
      .set(tenant.headers)
      .send({ name: 'ro', scopes: ['campaigns:read'] })
      .expect(201);
    const listed = await t
      .http()
      .get('/api/v1/campaigns')
      .set('x-api-key', key.body.secret)
      .expect(200);
    expect(listed.body.total).toBeGreaterThan(0);
    const denied = await t
      .http()
      .post('/api/v1/campaigns')
      .set('x-api-key', key.body.secret)
      .send({ name: 'x', channelId })
      .expect(403);
    expect(denied.body.error.code).toBe('FORBIDDEN');
    await t
      .http()
      .delete(`/api/v1/campaigns/${created.id}`)
      .set('x-api-key', key.body.secret)
      .expect(403);
  });
});
