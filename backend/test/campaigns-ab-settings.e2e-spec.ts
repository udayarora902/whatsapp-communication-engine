import { batchJobId } from '../src/modules/campaigns/campaigns.contracts';
import { validateTemplateParameters } from '../src/modules/templates/template-variables';
import { CampaignsHarness, fakeLinks, fakeMessaging } from './campaigns.harness';

describe('Campaign A/B settings, text link tracking and carousels (e2e)', () => {
  const h = new CampaignsHarness();
  const t = h.t;
  const templates: Record<string, string> = {};

  beforeAll(async () => {
    await h.init({ realSegments: true });
    Object.assign(templates, await h.createAbTemplates());
  });

  afterAll(() => t.close());
  beforeEach(() => h.resetFakes());

  const abTest = (overrides: Record<string, unknown> = {}) => h.abTestBody(templates, overrides);

  it('validates A/B settings', async () => {
    const [contact] = await h.createContacts(1);
    const post = (test: Record<string, unknown>) =>
      t
        .http()
        .post('/api/v1/campaigns')
        .set(h.tenant.headers)
        .send({
          name: 'ab',
          channelId: h.channelId,
          audience: { contactIds: [contact.id] },
          abTest: test,
        });
    const weights = await post(
      abTest({
        variants: [
          { key: 'A', name: 'a', templateId: templates.a, weight: 60 },
          { key: 'B', name: 'b', templateId: templates.b, weight: 30 },
        ],
      }),
    ).expect(422);
    expect(weights.body.error.details).toMatchObject({ totalWeight: 90 });
    await post(
      abTest({
        variants: [
          { key: 'A', name: 'a', templateId: templates.a, weight: 50 },
          { key: 'B', name: 'b', templateId: templates.pending, weight: 50 },
        ],
      }),
    ).expect(422);
    await post(abTest({ variants: [{ key: 'A', name: 'a', weight: 100 }] })).expect(400);
    await post(abTest({ testAudiencePercent: 60 })).expect(400);
    await post(abTest({ decideAfterMinutes: 5 })).expect(400);
    const created = await post(abTest()).expect(201);
    expect(created.body.campaignVariants.map((v: { key: string }) => v.key)).toEqual(['A', 'B']);
    const disabled = await t
      .http()
      .patch(`/api/v1/campaigns/${created.body.id}`)
      .set(h.tenant.headers)
      .send({ abTest: { enabled: false } })
      .expect(200);
    expect(disabled.body.abTest).toBeNull();
    expect(disabled.body.campaignVariants).toEqual([]);
    const plain = await t
      .http()
      .get(`/api/v1/campaigns/${created.body.id}/ab`)
      .set(h.tenant.headers)
      .expect(200);
    expect(plain.body.enabled).toBe(false);
  });

  it('rewrites text bodies through the links service unless tracking is off', async () => {
    const contacts = await h.createContacts(2);
    const tracked = await h.createCampaign([contacts[0].id], {
      variableMapping: { body: 'Hi, see https://shop.example.com/new' },
    });
    await h.start(tracked.id);
    await h.runBatch(tracked.id, batchJobId(tracked.id, 0));
    expect(fakeMessaging.calls[0].text).toBe('Hi, see https://qr.test/t');
    expect(fakeLinks.rewritten[0].context).toMatchObject({
      campaignId: tracked.id,
      contactId: contacts[0].id,
    });
    fakeMessaging.calls = [];
    const untracked = await h.createCampaign([contacts[1].id], {
      variableMapping: { body: 'Hi, see https://shop.example.com/new' },
      trackLinks: false,
    });
    await h.start(untracked.id);
    await h.runBatch(untracked.id, batchJobId(untracked.id, 0));
    expect(fakeMessaging.calls[0].text).toBe('Hi, see https://shop.example.com/new');
    expect(fakeLinks.rewritten).toHaveLength(1);
  });

  it('fills carousel card parameters and signs card header media on the MOCK channel', async () => {
    const card = (body: string) => ({
      components: [
        { type: 'HEADER', format: 'IMAGE' },
        { type: 'BODY', text: body },
        {
          type: 'BUTTONS',
          buttons: [{ type: 'URL', text: 'Buy', url: 'https://shop.example.com/p/{{1}}' }],
        },
      ],
    });
    const components = [
      { type: 'BODY', text: 'Hi {{1}}' },
      { type: 'CAROUSEL', cards: [card('{{1}} for you'), card('Only {{1}} left')] },
    ];
    const templateId = await h.createTemplate('carousel_picks', components, [
      { component: 'body', name: '1' },
    ]);
    const org = h.tenant.organizationId;
    const [contact] = await h.createContacts(1);
    const mapping = {
      '1': '{{customer.first_name}}',
      'card.0.body.1': 'Sneakers',
      'card.0.button.0.1': 'sku-1',
      'card.0.header': `${org}/campaigns/card-0.jpg`,
      'card.1.body.1': '{{customer.first_name}}',
      'card.1.button.0.1': 'sku-2',
      'card.1.header': `${org}/campaigns/card-1.jpg`,
    };
    await t
      .http()
      .post('/api/v1/campaigns')
      .set(h.tenant.headers)
      .send({
        name: 'foreign',
        channelId: h.channelId,
        templateId,
        audience: { contactIds: [contact.id] },
        variableMapping: { ...mapping, 'card.1.header': 'other-org/file.jpg' },
      })
      .expect(422);
    const created = await h.createCampaign([contact.id], { templateId, variableMapping: mapping });
    await h.start(created.id);
    await h.runBatch(created.id, batchJobId(created.id, 0));
    const sent = fakeMessaging.calls[0].template!;
    expect(sent.name).toBe('carousel_picks');
    const carousel = sent.components!.find((c) => c.type === 'carousel')!;
    expect(carousel.cards).toHaveLength(2);
    expect(carousel.cards![1].components).toEqual([
      { type: 'header', parameters: [{ type: 'image', value: expect.stringContaining('card-1') }] },
      { type: 'body', parameters: [{ type: 'text', value: contact.firstName }] },
      { type: 'button', subType: 'url', index: 0, parameters: [{ type: 'text', value: 'sku-2' }] },
    ]);
    expect(validateTemplateParameters(components, sent.components)).toEqual({
      ok: true,
      errors: [],
    });
  });
});
