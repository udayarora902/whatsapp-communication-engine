import { Contact } from '@prisma/client';
import { batchJobId } from '../src/modules/campaigns/campaigns.contracts';
import { CampaignsHarness, fakeMessaging } from './campaigns.harness';

describe('Campaign retargeting and engagement segments (e2e)', () => {
  const h = new CampaignsHarness();
  const t = h.t;
  let contacts: Contact[];
  let sourceId: string;

  beforeAll(async () => {
    await h.init({ realSegments: true });
    contacts = await h.createContacts(6);
    const source = await h.createCampaign(contacts.map((c) => c.id));
    sourceId = source.id;
    await h.start(sourceId);
    await h.runBatch(sourceId, batchJobId(sourceId, 0));
    // Contacts 0 and 1 clicked; 2 opts out and 3 is suppressed after the send.
    await t.prisma.campaignRecipient.updateMany({
      where: { campaignId: sourceId, contactId: { in: [contacts[0].id, contacts[1].id] } },
      data: { clickedAt: new Date() },
    });
    await t.prisma.contact.update({
      where: { id: contacts[2].id },
      data: { optInStatus: 'OPTED_OUT' },
    });
    await t.prisma.suppressionEntry.create({
      data: {
        organizationId: h.tenant.organizationId,
        phoneE164: contacts[3].phoneE164,
        reason: 'complaint',
      },
    });
  });

  afterAll(() => t.close());
  beforeEach(() => h.resetFakes());

  const preview = (audience: string, id = sourceId, headers = h.tenant.headers) =>
    t.http().get(`/api/v1/campaigns/${id}/retarget/preview?audience=${audience}`).set(headers);

  it('previews retarget audiences without opted out or suppressed contacts', async () => {
    expect((await preview('not_clicked').expect(200)).body).toMatchObject({
      sourceCampaignId: sourceId,
      audience: 'not_clicked',
      count: 2,
      capped: false,
    });
    expect((await preview('clicked').expect(200)).body.count).toBe(2);
    expect((await preview('sent').expect(200)).body.count).toBe(4);
    expect((await preview('replied').expect(200)).body.count).toBe(0);
    await preview('opened').expect(400);
  });

  it('creates a draft follow up whose preview count matches and sends only to non clickers', async () => {
    const expected = (await preview('not_clicked').expect(200)).body.count;
    const res = await t
      .http()
      .post(`/api/v1/campaigns/${sourceId}/retarget`)
      .set(h.tenant.headers)
      .send({
        audience: 'not_clicked',
        name: 'Follow up',
        variableMapping: { body: 'Still interested?' },
      })
      .expect(201);
    expect(res.body).toMatchObject({ status: 'DRAFT', sourceCampaignId: sourceId });
    expect(res.body.audience.rules.conditions[0]).toEqual({
      field: 'campaign_engagement',
      operator: 'not_clicked',
      value: { campaignId: sourceId },
    });
    const draftPreview = await t
      .http()
      .post(`/api/v1/campaigns/${res.body.id}/preview`)
      .set(h.tenant.headers)
      .send({})
      .expect(200);
    expect(draftPreview.body.estimatedRecipients).toBe(expected);

    await h.start(res.body.id);
    await h.runBatch(res.body.id, batchJobId(res.body.id, 0));
    expect(fakeMessaging.calls.map((c) => c.contactId).sort()).toEqual(
      [contacts[4].id, contacts[5].id].sort(),
    );
    expect(fakeMessaging.calls[0].text).toBe('Still interested?');
  });

  it('evaluates engagement conditions in segment previews', async () => {
    const count = async (conditions: unknown[]) =>
      (
        await t
          .http()
          .post('/api/v1/segments/preview')
          .set(h.tenant.headers)
          .send({ rules: { combinator: 'and', conditions } })
          .expect(200)
      ).body.count;
    const engagement = (operator: string, value: unknown) => ({
      field: 'campaign_engagement',
      operator,
      value,
    });
    expect(await count([engagement('clicked', { campaignId: sourceId })])).toBe(2);
    // Segment counts do not apply sending exclusions, so the opted out and suppressed contacts count.
    expect(await count([engagement('not_clicked', { campaignId: sourceId })])).toBe(4);
    expect(await count([engagement('sent', { campaignIds: [sourceId], withinDays: 7 })])).toBe(6);
    expect(await count([{ field: 'lastClickedAt', operator: 'within_days', value: 1 }])).toBe(2);
    expect(
      await count([
        engagement('not_clicked', { campaignId: sourceId }),
        { field: 'optInStatus', operator: 'neq', value: 'OPTED_OUT' },
      ]),
    ).toBe(3);
    const bad = await t
      .http()
      .post('/api/v1/segments/preview')
      .set(h.tenant.headers)
      .send({ rules: { combinator: 'and', conditions: [engagement('clicked', {})] } })
      .expect(422);
    expect(bad.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('refuses unsent sources and other tenants', async () => {
    const draft = await h.createCampaign([contacts[0].id]);
    const res = await preview('not_read', draft.id).expect(409);
    expect(res.body.error.code).toBe('INVALID_STATE');
    await t
      .http()
      .post(`/api/v1/campaigns/${draft.id}/retarget`)
      .set(h.tenant.headers)
      .send({ audience: 'not_read', name: 'x' })
      .expect(409);
    const other = await t.createTenant();
    await preview('not_clicked', sourceId, other.headers).expect(404);
  });
});
