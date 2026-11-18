import { CampaignsHarness, fakeMessaging } from './campaigns.harness';

describe('Campaigns plan limits and template media (e2e)', () => {
  const h = new CampaignsHarness();
  const t = h.t;

  beforeAll(async () => {
    await h.init();
  });

  afterAll(() => t.close());
  beforeEach(() => h.resetFakes());

  it('sends the header media as a signed url and orders variables from the template', async () => {
    const { tenant, channelId } = h;
    const template = await t.prisma.messageTemplate.create({
      data: {
        organizationId: tenant.organizationId,
        channelId,
        name: 'promo_banner',
        language: 'en',
        category: 'MARKETING',
        status: 'APPROVED',
        components: [
          { type: 'HEADER', format: 'IMAGE' },
          { type: 'BODY', text: 'Code {{2}} for {{1}}' },
        ],
        // Shape written by extractTemplateVariables in the templates domain.
        variables: [
          { component: 'body', name: '2' },
          { component: 'body', name: '1' },
        ],
      },
    });
    const [contact] = await h.createContacts(1);
    const mediaKey = `${tenant.organizationId}/campaigns/banner.jpg`;
    const campaign = await h.createCampaign([contact.id], {
      templateId: template.id,
      mediaKey,
      variableMapping: { '1': '{{customer.first_name}}', '2': 'WELCOME10' },
    });
    await t
      .http()
      .post(`/api/v1/campaigns/${campaign.id}/test`)
      .set(tenant.headers)
      .send({ contactId: contact.id })
      .expect(200);
    const components = fakeMessaging.calls[0].template?.components ?? [];
    const header = components.find((c) => c.type === 'header');
    expect(header?.parameters[0].type).toBe('image');
    const link = header?.parameters[0].value as string;
    expect(link).not.toBe(mediaKey);
    const url = new URL(link);
    expect(url.searchParams.get('key')).toBe(mediaKey);
    expect(url.searchParams.get('signature')).toBeTruthy();
    expect(components.find((c) => c.type === 'body')?.parameters).toEqual([
      { type: 'text', value: contact.firstName },
      { type: 'text', value: 'WELCOME10' },
    ]);
  });

  it('enforces campaignsPerMonth on start', async () => {
    const { tenant } = h;
    await t
      .http()
      .post('/api/v1/billing/subscription/change')
      .set(tenant.headers)
      .send({ planKey: 'free', billingInterval: 'MONTHLY' })
      .expect(200);
    const contacts = await h.createContacts(1);
    // A campaign started last month does not count against this month.
    const old = await h.createCampaign([contacts[0].id]);
    await t.prisma.campaign.update({
      where: { id: old.id },
      data: { status: 'COMPLETED', startedAt: new Date(Date.UTC(2020, 0, 15)) },
    });
    for (let i = 0; i < 5; i += 1) {
      const campaign = await h.createCampaign([contacts[0].id]);
      await h.start(campaign.id);
    }
    const sixth = await h.createCampaign([contacts[0].id]);
    const res = await t
      .http()
      .post(`/api/v1/campaigns/${sixth.id}/start`)
      .set(tenant.headers)
      .expect(402);
    expect(res.body.error).toMatchObject({
      code: 'PLAN_LIMIT_EXCEEDED',
      details: { kind: 'campaignsPerMonth', limit: 5, currentCount: 5 },
    });
    expect((await h.campaign(sixth.id)).status).toBe('DRAFT');
  });

  it('serializes concurrent starts so campaignsPerMonth is never exceeded', async () => {
    const other = await t.createTenant();
    const channel = await t.createMockChannel(other.organizationId);
    await t
      .http()
      .post('/api/v1/billing/subscription/change')
      .set(other.headers)
      .send({ planKey: 'free', billingInterval: 'MONTHLY' })
      .expect(200);
    const contact = await t.prisma.contact.create({
      data: { organizationId: other.organizationId, phoneE164: '+919811100001' },
    });
    const ids: string[] = [];
    for (let i = 0; i < 7; i += 1) {
      const res = await t
        .http()
        .post('/api/v1/campaigns')
        .set(other.headers)
        .send({ name: `Race ${i}`, channelId: channel.id, audience: { contactIds: [contact.id] } })
        .expect(201);
      ids.push(res.body.id);
    }
    const results = await Promise.all(
      ids.map((id) => t.http().post(`/api/v1/campaigns/${id}/start`).set(other.headers)),
    );
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 200, 200, 200, 200, 402, 402]);
    const queued = await t.prisma.campaign.count({
      where: { organizationId: other.organizationId, status: 'QUEUING' },
    });
    expect(queued).toBe(5);
  });
});
