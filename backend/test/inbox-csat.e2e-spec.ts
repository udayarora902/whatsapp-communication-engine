import { getQueueToken } from '@nestjs/bullmq';
import { Contact, Conversation } from '@prisma/client';
import { Queue } from 'bullmq';
import { QUEUES } from '../src/infra/queue/queue-names';
import { csatJobId } from '../src/modules/inbox/csat';
import { CsatJobData, CsatSurveyService } from '../src/modules/inbox/csat-survey.service';
import * as fx from './utils/inbox-fixtures';
import { TestApp, TestTenant } from './utils/test-app';

type Interactive = {
  type: string;
  action: {
    sections?: Array<{ rows: Array<{ id: string }> }>;
    buttons?: Array<{ reply: { id: string } }>;
  };
};

// CSAT surveys end to end: resolve through the API, run the queued INBOX_AUTOMATION job directly,
// answer with the reply id and check the rating, the comment and that the conversation stays
// resolved even though messaging reopens it on inbound traffic.
describe('Inbox CSAT surveys (e2e)', () => {
  const t = new TestApp();
  const messaging = fx.createFakeMessaging();
  let owner: TestTenant;
  let agent: fx.InvitedMember;
  let [asOwner, asAgent]: fx.ApiClient[] = [];
  let channelId: string;
  let contact: Contact;
  let teamId: string;
  let queue: Queue<CsatJobData>;
  const conv = (overrides = {}) =>
    fx.createConversation(
      t.prisma,
      { organizationId: owner.organizationId, channelId, contactId: contact.id },
      { assigneeId: agent.userId, teamId, ...overrides },
    );
  const row = (id: string) => t.prisma.conversation.findUniqueOrThrow({ where: { id } });
  const surveys = () => t.app.get(CsatSurveyService);

  // Resolves through the API like an agent would and returns the job the listener queued.
  const resolve = async (c: Conversation) => {
    await asOwner.patch(`/conversations/${c.id}`, { status: 'RESOLVED' });
    const { resolvedAt } = await row(c.id);
    const jobId = csatJobId(c.id, resolvedAt!);
    return fx.waitFor(() => queue.getJob(jobId));
  };
  const surveySent = (c: Conversation) =>
    messaging.calls.filter(
      (m) => m.conversationId === c.id && m.idempotencyKey?.startsWith('csat:'),
    );

  beforeAll(async () => {
    ({ owner, agent, channelId, contact } = await fx.bootInboxSuite(t, messaging));
    [asOwner, asAgent] = [owner, agent].map((u) => fx.apiClient(t, u.headers));
    queue = t.app.get<Queue<CsatJobData>>(getQueueToken(QUEUES.INBOX_AUTOMATION));
    teamId = (await asOwner.post('/teams', { name: 'Support' })).id as string;
    await t.prisma.teamMember.create({ data: { teamId, userId: agent.userId } });
    await asOwner.put('/inbox/settings', {
      csat: { enabled: true, question: 'How did we do?', commentPrompt: 'Tell us more?' },
    });
  });

  afterAll(async () => {
    await t.close();
  });

  it('sends a star survey, stores the rating and comment and keeps the conversation resolved', async () => {
    const c = await conv();
    const job = await resolve(c);
    expect(job.data).toMatchObject({ organizationId: owner.organizationId, conversationId: c.id });
    expect(await surveys().sendSurvey(job.data)).toBe('sent');
    const [survey] = surveySent(c);
    expect(survey).toMatchObject({ type: 'INTERACTIVE', senderType: 'SYSTEM' });
    const interactive = survey.interactive as Interactive;
    expect(interactive.type).toBe('list');
    const rows = interactive.action.sections![0].rows;
    expect(rows).toHaveLength(5);
    const response = await t.prisma.csatResponse.findFirstOrThrow({
      where: { conversationId: c.id },
    });
    expect(response).toMatchObject({ status: 'SENT', assigneeId: agent.userId, teamId });
    expect(rows[1].id).toBe(`csat:${response.id}:4`);

    // A retried job reuses the row and the idempotency key, so messaging returns the same message.
    expect(await surveys().sendSurvey(job.data)).toBe('sent');
    expect(new Set(surveySent(c).map((m) => m.idempotencyKey))).toEqual(
      new Set([`csat:${response.id}`]),
    );
    expect(await t.prisma.csatResponse.count({ where: { conversationId: c.id } })).toBe(1);

    await fx.receiveInbound(t, c, {
      reply: { kind: 'list', id: rows[1].id, title: 'Good' },
      times: 2,
    });
    expect(
      await t.prisma.csatResponse.findUniqueOrThrow({ where: { id: response.id } }),
    ).toMatchObject({
      rating: 4,
      status: 'AWAITING_COMMENT',
    });
    expect((await row(c.id)).status).toBe('RESOLVED');
    const prompts = messaging.calls.filter(
      (m) => m.idempotencyKey === `csat-comment:${response.id}`,
    );
    expect(prompts.map((m) => m.text)).toEqual(['Tell us more?']);

    await fx.receiveInbound(t, c, { text: 'Quick and friendly' });
    expect(
      await t.prisma.csatResponse.findUniqueOrThrow({ where: { id: response.id } }),
    ).toMatchObject({
      comment: 'Quick and friendly',
      status: 'COMPLETED',
    });
    expect((await row(c.id)).status).toBe('RESOLVED');
    expect(messaging.calls.some((m) => m.idempotencyKey === `csat-thanks:${response.id}`)).toBe(
      true,
    );
  });

  it('uses thumbs buttons, completes without a comment prompt and leaves real follow ups open', async () => {
    await asOwner.put('/inbox/settings', {
      csat: { enabled: true, scale: 'thumbs', commentPrompt: null },
    });
    const c = await conv();
    const job = await resolve(c);
    expect(await surveys().sendSurvey(job.data)).toBe('sent');
    const buttons = (surveySent(c)[0].interactive as Interactive).action.buttons!;
    expect(buttons.map((b) => b.reply.id.split(':')[2])).toEqual(['5', '1']);
    await fx.receiveInbound(t, c, { text: 'Actually one more question' });
    await fx.receiveInbound(t, c, {
      reply: { kind: 'button', id: buttons[0].reply.id, title: 'Yes' },
    });
    const answer = await t.prisma.csatResponse.findFirstOrThrow({
      where: { conversationId: c.id },
    });
    expect(answer).toMatchObject({ rating: 5, status: 'COMPLETED' });
    // The customer wrote something else after the survey, so the conversation stays open.
    expect((await row(c.id)).status).toBe('OPEN');
  });

  it('skips closed service windows, non human resolutions and excluded teams, and expires', async () => {
    const stale = await conv({ lastInboundAt: new Date(Date.now() - 2 * 24 * 3600_000) });
    const job = await resolve(stale);
    expect(await surveys().sendSurvey(job.data)).toBe('window_closed');
    expect(await t.prisma.csatResponse.count({ where: { conversationId: stale.id } })).toBe(0);
    const c = await conv({ status: 'RESOLVED', resolvedAt: new Date() });
    const payload = { conversationId: c.id, resolvedById: null, source: 'bulk' };
    expect(await surveys().scheduleOnResolve(owner.organizationId, payload)).toBeNull();
    const bulk = { ...payload, resolvedById: agent.userId };
    expect(await surveys().scheduleOnResolve(owner.organizationId, bulk)).toBeNull();
    await asOwner.put('/inbox/settings', { csat: { enabled: true, excludeTeamIds: [teamId] } });
    const human = { conversationId: c.id, resolvedById: agent.userId };
    expect(await surveys().scheduleOnResolve(owner.organizationId, human)).toBeNull();
    await asOwner.put('/inbox/settings', { csat: { enabled: true, excludeTeamIds: [] } });

    const old = await t.prisma.csatResponse.create({
      data: {
        organizationId: owner.organizationId,
        conversationId: c.id,
        contactId: contact.id,
        assigneeId: agent.userId,
        teamId,
        expiresAt: new Date(Date.now() - 1000),
      },
    });
    expect(await surveys().expire()).toBeGreaterThanOrEqual(1);
    expect((await t.prisma.csatResponse.findUniqueOrThrow({ where: { id: old.id } })).status).toBe(
      'EXPIRED',
    );
  });

  it('summarizes, lists with permissions and isolates tenants', async () => {
    const summary = await asAgent.get('/inbox/csat/summary');
    expect(summary).toMatchObject({
      sent: 3,
      responded: 2,
      responseRate: 0.6667,
      averageRating: 4.5,
      satisfactionRate: 1,
      distribution: { '1': 0, '2': 0, '3': 0, '4': 1, '5': 1 },
    });
    expect(summary.perAgent).toEqual([
      expect.objectContaining({ userId: agent.userId, sent: 3, responded: 2, averageRating: 4.5 }),
    ]);
    expect(summary.perTeam).toEqual([
      expect.objectContaining({ teamId, name: 'Support', sent: 3 }),
    ]);
    await asAgent.get('/inbox/csat/summary?from=2026-02-01T00:00:00Z&to=2026-01-01T00:00:00Z', 422);
    const metrics = await asOwner.get('/inbox/metrics');
    expect(metrics.csat).toMatchObject({ sent: 3, responded: 2, averageRating: 4.5 });

    await asAgent.get('/inbox/csat', 403);
    const listed = await asOwner.get('/inbox/csat?status=COMPLETED&pageSize=1');
    expect(listed).toMatchObject({ total: 2, hasMore: true });
    expect(await asOwner.get('/inbox/csat?rating=4')).toMatchObject({ total: 1 });

    const other = await t.createTenant({ email: 'csat-other@example.com' });
    const asOther = fx.apiClient(t, other.headers);
    expect(await asOther.get('/inbox/csat')).toMatchObject({ total: 0 });
    expect(await asOther.get('/inbox/csat/summary')).toMatchObject({
      sent: 0,
      averageRating: null,
    });
  });
});
