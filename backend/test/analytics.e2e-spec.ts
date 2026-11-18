import { TestApp, TestTenant } from './utils/test-app';

describe('Analytics (e2e)', () => {
  const t = new TestApp();
  let owner: TestTenant;
  const from = new Date(Date.now() - 3 * 86400000).toISOString();
  const to = new Date(Date.now() + 3600000).toISOString();

  beforeAll(async () => {
    await t.init();
    await t.resetDatabase();
    owner = await t.createTenant();
    const orgId = owner.organizationId;
    const channel = await t.createMockChannel(orgId);
    const now = Date.now();
    const contacts = await Promise.all(
      [1, 2, 3].map((i) =>
        t.prisma.contact.create({
          data: {
            organizationId: orgId,
            phoneE164: `+9198765432${i}0`,
            fullName: `Contact ${i}`,
            lastMessageAt: i < 3 ? new Date(now - 3600000) : null,
            optInStatus: i === 3 ? 'OPTED_OUT' : 'OPTED_IN',
          },
        }),
      ),
    );
    const conv1 = await t.prisma.conversation.create({
      data: {
        organizationId: orgId,
        channelId: channel.id,
        contactId: contacts[0].id,
        status: 'RESOLVED',
        assigneeId: owner.userId,
        createdAt: new Date(now - 7200000),
        firstResponseAt: new Date(now - 7200000 + 60000),
        resolvedAt: new Date(now - 7200000 + 600000),
      },
    });
    await t.prisma.conversation.create({
      data: {
        organizationId: orgId,
        channelId: channel.id,
        contactId: contacts[1].id,
        status: 'OPEN',
      },
    });
    await t.prisma.conversationAssignment.create({
      data: { conversationId: conv1.id, assigneeId: owner.userId },
    });
    const base = {
      organizationId: orgId,
      channelId: channel.id,
      conversationId: conv1.id,
      contactId: contacts[0].id,
      provider: 'MOCK' as const,
      type: 'TEXT' as const,
    };
    await t.prisma.message.createMany({
      data: [
        { ...base, direction: 'INBOUND', status: 'RECEIVED' },
        { ...base, direction: 'OUTBOUND', status: 'READ' },
        { ...base, direction: 'OUTBOUND', status: 'DELIVERED' },
        { ...base, direction: 'OUTBOUND', status: 'FAILED' },
        { ...base, direction: 'OUTBOUND', status: 'SENT' },
      ],
    });
    const campaign = await t.prisma.campaign.create({
      data: {
        organizationId: orgId,
        channelId: channel.id,
        name: 'Diwali, sale',
        status: 'COMPLETED',
        totalRecipients: 2,
        stats: { attributedRevenue: 1500 },
      },
    });
    const sentAt = new Date(now - 3600000);
    await t.prisma.campaignRecipient.createMany({
      data: [
        {
          campaignId: campaign.id,
          contactId: contacts[0].id,
          phoneE164: contacts[0].phoneE164,
          status: 'REPLIED',
          sentAt,
          deliveredAt: sentAt,
          readAt: sentAt,
          repliedAt: sentAt,
        },
        {
          campaignId: campaign.id,
          contactId: contacts[1].id,
          phoneE164: contacts[1].phoneE164,
          status: 'DELIVERED',
          sentAt,
          deliveredAt: sentAt,
        },
      ],
    });
  });

  afterAll(async () => {
    await t.close();
  });

  it('computes the overview from seeded data', async () => {
    const res = await t
      .http()
      .get('/api/v1/analytics/overview')
      .query({ from, to })
      .set(owner.headers)
      .expect(200);
    const o = res.body;
    expect(o.contacts).toEqual({ total: 3, new: 3, active: 2, optedOut: 1 });
    expect(o.conversations).toMatchObject({
      total: 2,
      open: 1,
      resolved: 1,
      medianFirstResponseSeconds: 60,
      medianResolutionSeconds: 600,
    });
    expect(o.messages).toMatchObject({
      inbound: 1,
      outbound: 4,
      deliveryRate: 0.5,
      readRate: 0.25,
      failedRate: 0.25,
    });
    expect(o.campaigns).toMatchObject({
      count: 1,
      sent: 2,
      delivered: 2,
      read: 1,
      replied: 1,
      replyRate: 0.5,
      attributedRevenue: 1500,
      totalClicks: 0,
      conversions: 0,
      revenuePerMessage: 750,
    });
    expect(o.agents[0]).toMatchObject({
      userId: owner.userId,
      name: 'Test User',
      assigned: 1,
      resolved: 1,
      avgFirstResponseSeconds: 60,
    });
    expect(o.ai.runs).toBe(0);
    expect(o.revenue).toEqual({ ordersFromIntegrations: 0, amountByCurrency: {} });
  });

  it('returns per campaign and per agent tables', async () => {
    const campaigns = await t
      .http()
      .get('/api/v1/analytics/campaigns')
      .query({ from, to })
      .set(owner.headers)
      .expect(200);
    expect(campaigns.body[0]).toMatchObject({
      name: 'Diwali, sale',
      recipients: 2,
      replied: 1,
      attributionSource: 'reply',
    });
    const agents = await t
      .http()
      .get('/api/v1/analytics/agents')
      .query({ from, to })
      .set(owner.headers)
      .expect(200);
    expect(agents.body).toHaveLength(1);
  });

  it('buckets messages by day and rejects long hourly ranges', async () => {
    const res = await t
      .http()
      .get('/api/v1/analytics/messages/timeseries')
      .query({ from, to, interval: 'day' })
      .set(owner.headers)
      .expect(200);
    expect(res.body.buckets.length).toBeGreaterThanOrEqual(4);
    const totals = res.body.buckets.reduce(
      (acc: { i: number; o: number }, b: { inbound: number; outbound: number }) => ({
        i: acc.i + b.inbound,
        o: acc.o + b.outbound,
      }),
      { i: 0, o: 0 },
    );
    expect(totals).toEqual({ i: 1, o: 4 });
    const old = new Date(Date.now() - 30 * 86400000).toISOString();
    await t
      .http()
      .get('/api/v1/analytics/messages/timeseries')
      .query({ from: old, to, interval: 'hour' })
      .set(owner.headers)
      .expect(422);
  });

  it('exports CSV reports', async () => {
    const res = await t
      .http()
      .get('/api/v1/analytics/export')
      .query({ report: 'campaigns', format: 'csv', from, to })
      .set(owner.headers)
      .expect(200);
    expect(res.headers['content-type']).toContain('text/csv');
    const lines = res.text.split('\r\n');
    expect(lines[0]).toBe(
      'id,name,status,createdAt,startedAt,completedAt,totalRecipients,recipients,sent,delivered,read,replied,failed,replyRate,attributedRevenue,' +
        'totalClicks,uniqueClicks,clickThroughRate,conversions,conversionRate,attributedRevenueMinor,attributionSource,revenuePerMessage',
    );
    expect(lines[1]).toContain('"Diwali, sale"');
    const overview = await t
      .http()
      .get('/api/v1/analytics/export')
      .query({ report: 'overview', from, to })
      .set(owner.headers)
      .expect(200);
    expect(overview.text.startsWith('metric,value\r\n')).toBe(true);
    expect(overview.text).toContain('contacts.total,3');
  });

  it('stores scheduled report settings', async () => {
    const put = await t
      .http()
      .put('/api/v1/analytics/scheduled-reports')
      .set(owner.headers)
      .send({ weekly: true, recipients: [owner.userId] })
      .expect(200);
    expect(put.body).toEqual({ weekly: true, recipients: [owner.userId] });
    const get = await t
      .http()
      .get('/api/v1/analytics/scheduled-reports')
      .set(owner.headers)
      .expect(200);
    expect(get.body.weekly).toBe(true);
    await t
      .http()
      .put('/api/v1/analytics/scheduled-reports')
      .set(owner.headers)
      .send({ weekly: true, recipients: ['00000000-0000-4000-8000-000000000000'] })
      .expect(422);
  });

  it('lets an API key with analytics:read read the overview only', async () => {
    const key = await t
      .http()
      .post('/api/v1/api-keys')
      .set(owner.headers)
      .send({ name: 'bi', scopes: ['analytics:read'] })
      .expect(201);
    const res = await t
      .http()
      .get('/api/v1/analytics/overview')
      .query({ from, to })
      .set('x-api-key', key.body.secret)
      .expect(200);
    expect(res.body.contacts.total).toBe(3);
    await t.http().get('/api/v1/analytics/campaigns').set('x-api-key', key.body.secret).expect(403);
    const noScope = await t
      .http()
      .post('/api/v1/api-keys')
      .set(owner.headers)
      .send({ name: 'c', scopes: ['contacts:read'] })
      .expect(201);
    await t
      .http()
      .get('/api/v1/analytics/overview')
      .set('x-api-key', noScope.body.secret)
      .expect(403);
  });
});
