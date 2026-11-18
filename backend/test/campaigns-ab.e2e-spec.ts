import { EventEmitter2 } from '@nestjs/event-emitter';
import { abDecideJobId } from '../src/modules/campaigns/ab/campaign-ab.types';
import { batchJobId } from '../src/modules/campaigns/campaigns.contracts';
import { CampaignsHarness, fakeLinks, fakeMessaging } from './campaigns.harness';

describe('Campaign A/B testing and link tracking (e2e)', () => {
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

  const startAb = async (contactCount: number, overrides: Record<string, unknown> = {}) => {
    const contacts = await h.createContacts(contactCount);
    const created = await h.createCampaign(
      contacts.map((c) => c.id),
      { batchSize: 500, abTest: abTest(overrides) },
    );
    await h.start(created.id);
    return created.id;
  };

  const templateOf = (call: (typeof fakeMessaging.calls)[number]) => call.template?.name;

  it('sends only the test cohort, decides by click rate and sends the holdout the winner', async () => {
    const winnerEvents: unknown[] = [];
    t.app.get(EventEmitter2).on('campaign.ab_winner_selected', (e) => winnerEvents.push(e));
    const id = await startAb(200);
    const campaign = await h.campaign(id);
    expect(campaign.status).toBe('RUNNING');
    const decideJob = await h.abQueue.getJob(abDecideJobId(id));
    expect(decideJob?.opts.delay).toBe(60 * 60_000);

    const rows = await h.recipients(id);
    const byKey = (key: string | null) => rows.filter((r) => r.variantKey === key);
    const [cohortA, cohortB, holdout] = [byKey('A'), byKey('B'), byKey(null)];
    expect(cohortA.length).toBeGreaterThan(30);
    expect(cohortB.length).toBeGreaterThan(30);
    expect(holdout.length).toBeGreaterThan(60);
    expect(holdout.every((r) => r.status === 'PENDING')).toBe(true);

    await h.runBatch(id, batchJobId(id, 0));
    const tested = cohortA.length + cohortB.length;
    expect(fakeMessaging.calls).toHaveLength(tested);
    expect(fakeMessaging.calls.filter((c) => templateOf(c) === 'ab_offer_a')).toHaveLength(
      cohortA.length,
    );
    const bCalls = fakeMessaging.calls.filter((c) => templateOf(c) === 'ab_offer_b');
    expect(bCalls).toHaveLength(cohortB.length);
    const button = bCalls[0].template?.components?.find((c) => c.type === 'button');
    expect(button?.parameters[0].value).toMatch(/^https:\/\/qr\.test\/c\d+$/);
    expect(fakeLinks.created).toHaveLength(cohortB.length);
    expect(fakeLinks.created[0]).toMatchObject({
      url: 'https://shop.example.com/sale',
      context: { organizationId: h.tenant.organizationId, campaignId: id, variantKey: 'B' },
    });
    expect((await h.recipients(id)).filter((r) => r.status === 'PENDING')).toHaveLength(
      holdout.length,
    );
    expect((await h.campaign(id)).status).toBe('RUNNING');

    // Every test message is delivered and read; B gets clicks on most messages, A on a few.
    const now = new Date();
    await t.prisma.campaignRecipient.updateMany({
      where: { campaignId: id, variantKey: { not: null } },
      data: { status: 'READ', deliveredAt: now, readAt: now },
    });
    await t.prisma.campaignRecipient.updateMany({
      where: { id: { in: cohortB.slice(0, 25).map((r) => r.id) } },
      data: { clickedAt: now },
    });
    await t.prisma.campaignRecipient.updateMany({
      where: { id: { in: cohortA.slice(0, 2).map((r) => r.id) } },
      data: { clickedAt: now, convertedAt: now, revenueMinor: 1500 },
    });
    const report = await t
      .http()
      .get(`/api/v1/campaigns/${id}/ab`)
      .set(h.tenant.headers)
      .expect(200);
    expect(report.body.significance).toMatchObject({ leader: 'B', runnerUp: 'A' });
    expect(report.body.significance.pValue).toBeLessThan(0.05);
    expect(report.body.holdout).toEqual({ total: holdout.length, pending: holdout.length });

    fakeMessaging.calls = [];
    await h.runJob(h.abQueue, abDecideJobId(id), h.abProcessor);
    const variants = await t.prisma.campaignVariant.findMany({
      where: { campaignId: id },
      orderBy: { key: 'asc' },
    });
    expect(variants.map((v) => v.isWinner)).toEqual([false, true]);
    expect(variants[1].stats).toMatchObject({ key: 'B', clicked: 25 });
    expect((await h.campaign(id)).winnerSelectedAt).toBeTruthy();
    expect(winnerEvents).toHaveLength(1);
    const notice = await t.prisma.notification.findFirst({
      where: { organizationId: h.tenant.organizationId, type: 'campaign.ab_winner_selected' },
    });
    expect(notice?.userId).toBe(campaign.createdById);

    await h.runBatch(id, batchJobId(id, 0, 'winner'));
    expect(fakeMessaging.calls).toHaveLength(holdout.length);
    expect(fakeMessaging.calls.every((c) => templateOf(c) === 'ab_offer_b')).toBe(true);
    expect((await h.campaign(id)).status).toBe('COMPLETED');

    // A retried decision neither reselects nor resends.
    await h.abService.decide(h.tenant.organizationId, id);
    expect(fakeMessaging.calls).toHaveLength(holdout.length);

    const stats = await t
      .http()
      .get(`/api/v1/campaigns/${id}/stats`)
      .set(h.tenant.headers)
      .expect(200);
    expect(stats.body.stats).toMatchObject({
      uniqueClicks: 27,
      converted: 2,
      revenueMinor: 3000,
      holdoutPending: 0,
    });
    expect(stats.body.stats.variants.B).toMatchObject({ clicked: 25, delivered: cohortB.length });
    expect(stats.body.stats.variants.A.conversionRate).toBeGreaterThan(0);
  });

  it('lets an operator pick the winner manually when auto send is off', async () => {
    const id = await startAb(20, { autoSendWinner: false, winnerMetric: 'read_rate' });
    await h.runBatch(id, batchJobId(id, 0));
    await h.runJob(h.abQueue, abDecideJobId(id), h.abProcessor);
    expect((await h.campaign(id)).winnerSelectedAt).toBeTruthy();
    expect(await h.batchQueue.getJob(batchJobId(id, 0, 'winner'))).toBeUndefined();
    expect((await h.campaign(id)).status).toBe('RUNNING');

    fakeMessaging.calls = [];
    await t
      .http()
      .post(`/api/v1/campaigns/${id}/ab/winner`)
      .set(h.tenant.headers)
      .send({ variantKey: 'Z' })
      .expect(400);
    const chosen = await t
      .http()
      .post(`/api/v1/campaigns/${id}/ab/winner`)
      .set(h.tenant.headers)
      .send({ variantKey: 'A' })
      .expect(200);
    expect(chosen.body).toMatchObject({ winnerKey: 'A', holdoutBatches: 1 });
    const holdout = (await h.recipients(id)).filter((r) => r.variantKey === null);
    await h.runBatch(id, batchJobId(id, 0, 'winner'));
    expect(fakeMessaging.calls).toHaveLength(holdout.length);
    expect(fakeMessaging.calls.every((c) => templateOf(c) === 'ab_offer_a')).toBe(true);
    const again = await t
      .http()
      .post(`/api/v1/campaigns/${id}/ab/winner`)
      .set(h.tenant.headers)
      .send({ variantKey: 'B' })
      .expect(409);
    expect(again.body.error.code).toBe('INVALID_STATE');
    const winners = await t.prisma.campaignVariant.findMany({
      where: { campaignId: id, isWinner: true },
    });
    expect(winners.map((v) => v.key)).toEqual(['A']);
  });

  it('keeps pause and cancel working during the test window', async () => {
    const paused = await startAb(20);
    await h.runBatch(paused, batchJobId(paused, 0));
    await t.http().post(`/api/v1/campaigns/${paused}/pause`).set(h.tenant.headers).expect(200);
    await h.runJob(h.abQueue, abDecideJobId(paused), h.abProcessor);
    fakeMessaging.calls = [];
    await h.runBatch(paused, batchJobId(paused, 0, 'winner'));
    expect(fakeMessaging.calls).toHaveLength(0);
    await t.http().post(`/api/v1/campaigns/${paused}/resume`).set(h.tenant.headers).expect(200);
    await h.runBatch(paused, batchJobId(paused, 0, 'winner-wait-1'));
    expect(fakeMessaging.calls.length).toBeGreaterThan(0);
    expect((await h.campaign(paused)).status).toBe('COMPLETED');

    const cancelled = await startAb(20);
    await h.runBatch(cancelled, batchJobId(cancelled, 0));
    await t.http().post(`/api/v1/campaigns/${cancelled}/cancel`).set(h.tenant.headers).expect(200);
    await h.runJob(h.abQueue, abDecideJobId(cancelled), h.abProcessor);
    const row = await h.campaign(cancelled);
    expect(row.winnerSelectedAt).toBeNull();
    const rows = await h.recipients(cancelled);
    expect(rows.filter((r) => r.variantKey === null).every((r) => r.status === 'SKIPPED')).toBe(
      true,
    );
  });
});
