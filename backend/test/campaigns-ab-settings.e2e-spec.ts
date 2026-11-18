import { batchJobId } from '../src/modules/campaigns/campaigns.contracts';
import { CampaignsHarness, fakeLinks, fakeMessaging } from './campaigns.harness';

describe('Campaign A/B settings and text link tracking (e2e)', () => {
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
});
