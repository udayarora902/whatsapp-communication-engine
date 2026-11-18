import { TestApp, TestTenant } from './utils/test-app';

// Seeds click and conversion data directly so analytics math is checked independently of the
// click pipeline, which test/links.e2e-spec.ts covers end to end.
describe('Analytics attribution (e2e)', () => {
  const t = new TestApp();
  let owner: TestTenant;
  let other: TestTenant;
  let campaignA: string;
  let campaignB: string;
  const from = new Date(Date.now() - 2 * 86400000).toISOString();
  const to = new Date(Date.now() + 3600000).toISOString();

  beforeAll(async () => {
    await t.init();
    await t.resetDatabase();
    owner = await t.createTenant();
    other = await t.createTenant();
    const orgId = owner.organizationId;
    const channel = await t.createMockChannel(orgId);
    const contacts = await Promise.all(
      [1, 2, 3, 4].map((i) =>
        t.prisma.contact.create({
          data: { organizationId: orgId, phoneE164: `+91987650100${i}`, fullName: `C${i}` },
        }),
      ),
    );
    const mk = (name: string) =>
      t.prisma.campaign.create({
        data: { organizationId: orgId, channelId: channel.id, name, status: 'COMPLETED' },
      });
    campaignA = (await mk('Click campaign')).id;
    campaignB = (await mk('Quiet campaign')).id;
    const at = new Date(Date.now() - 3600000);
    const delivered = { sentAt: at, deliveredAt: at };
    await t.prisma.campaignRecipient.createMany({
      data: [
        {
          campaignId: campaignA,
          contactId: contacts[0].id,
          ...delivered,
          readAt: at,
          clickedAt: at,
          convertedAt: at,
          revenueMinor: 250000,
        },
        {
          campaignId: campaignA,
          contactId: contacts[1].id,
          ...delivered,
          readAt: at,
          clickedAt: at,
        },
        { campaignId: campaignA, contactId: contacts[2].id, ...delivered },
        { campaignId: campaignA, contactId: contacts[3].id, sentAt: at, status: 'FAILED' as const },
        { campaignId: campaignB, contactId: contacts[0].id, ...delivered },
      ].map((r) => ({ phoneE164: '+910000000000', ...r })),
    });
    const link = await t.prisma.trackedLink.create({
      data: {
        organizationId: orgId,
        code: 'AnaLyt01',
        targetUrl: 'https://a.example.com',
        campaignId: campaignA,
      },
    });
    const click = (contactId: string, isBot = false) => ({
      organizationId: orgId,
      linkId: link.id,
      campaignId: campaignA,
      contactId,
      isBot,
      clickedAt: at,
    });
    await t.prisma.linkClick.createMany({
      data: [
        click(contacts[0].id),
        click(contacts[0].id),
        click(contacts[1].id),
        click(contacts[0].id, true),
        click(contacts[1].id, true),
      ],
    });
  });

  afterAll(async () => {
    await t.close();
  });

  it('adds click, conversion and revenue columns to the campaigns table', async () => {
    const res = await t
      .http()
      .get('/api/v1/analytics/campaigns')
      .query({ from, to })
      .set(owner.headers)
      .expect(200);
    const a = res.body.find((r: { id: string }) => r.id === campaignA);
    expect(a).toMatchObject({
      sent: 4,
      delivered: 3,
      totalClicks: 3,
      uniqueClicks: 2,
      clickThroughRate: 0.6667,
      conversions: 1,
      conversionRate: 0.3333,
      attributedRevenueMinor: 250000,
      attributedRevenue: 2500,
      attributionSource: 'click',
      revenuePerMessage: 625,
    });
    const b = res.body.find((r: { id: string }) => r.id === campaignB);
    expect(b).toMatchObject({ totalClicks: 0, attributedRevenue: 0, attributionSource: 'none' });
  });

  it('rolls the new metrics into the overview', async () => {
    const res = await t
      .http()
      .get('/api/v1/analytics/overview')
      .query({ from, to })
      .set(owner.headers)
      .expect(200);
    expect(res.body.campaigns).toMatchObject({
      count: 2,
      sent: 5,
      delivered: 4,
      totalClicks: 3,
      uniqueClicks: 2,
      clickThroughRate: 0.5,
      conversions: 1,
      conversionRate: 0.25,
      attributedRevenueMinor: 250000,
      attributedRevenue: 2500,
      revenuePerMessage: 500,
    });
  });

  it('returns per campaign and aggregate funnels without mixing cache entries', async () => {
    const one = await t
      .http()
      .get('/api/v1/analytics/funnel')
      .query({ campaignId: campaignA })
      .set(owner.headers)
      .expect(200);
    expect(one.body).toMatchObject({
      campaignId: campaignA,
      range: null,
      sent: 4,
      delivered: 3,
      read: 2,
      clicked: 2,
      converted: 1,
      attributedRevenueMinor: 250000,
    });
    expect(one.body.rates).toEqual({
      deliveryRate: 0.75,
      readRate: 0.6667,
      clickThroughRate: 0.6667,
      conversionRate: 0.3333,
      clickToConversionRate: 0.5,
    });
    const all = await t
      .http()
      .get('/api/v1/analytics/funnel')
      .query({ from, to })
      .set(owner.headers)
      .expect(200);
    expect(all.body).toMatchObject({ campaignId: null, sent: 5, delivered: 4, clicked: 2 });
    const b = await t
      .http()
      .get('/api/v1/analytics/funnel')
      .query({ campaignId: campaignB })
      .set(owner.headers)
      .expect(200);
    expect(b.body).toMatchObject({ sent: 1, clicked: 0, converted: 0 });
  });

  it('rejects bad ids, hides other tenants and exports the new CSV columns', async () => {
    await t
      .http()
      .get('/api/v1/analytics/funnel')
      .query({ campaignId: 'nope' })
      .set(owner.headers)
      .expect(400);
    await t
      .http()
      .get('/api/v1/analytics/funnel')
      .query({ campaignId: campaignA })
      .set(other.headers)
      .expect(404);
    const empty = await t.http().get('/api/v1/analytics/funnel').set(other.headers).expect(200);
    expect(empty.body.sent).toBe(0);
    const csv = await t
      .http()
      .get('/api/v1/analytics/export')
      .query({ report: 'campaigns', from, to })
      .set(owner.headers)
      .expect(200);
    const [header, ...rows] = csv.text.trim().split('\r\n');
    expect(header.endsWith('attributedRevenueMinor,attributionSource,revenuePerMessage')).toBe(
      true,
    );
    expect(rows.find((r) => r.startsWith(campaignA))).toContain(',250000,click,625');
  });
});
