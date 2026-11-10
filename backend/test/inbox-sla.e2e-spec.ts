import { Contact } from '@prisma/client';
import { ConversationSlaService } from '../src/modules/inbox/conversation-sla.service';
import { ConversationSnoozeService } from '../src/modules/inbox/conversation-snooze.service';
import { ConversationsCoreService } from '../src/modules/messaging/conversations-core.service';
import * as fx from './utils/inbox-fixtures';
import { TestApp, TestTenant } from './utils/test-app';

// SLA and snooze sweeps are driven by calling the cron methods directly; the schedulers are not
// awaited in tests.
describe('Inbox SLA and snooze (e2e)', () => {
  const t = new TestApp();
  let owner: TestTenant;
  let agent: fx.InvitedMember;
  let manager: fx.InvitedMember;
  let asOwner: fx.ApiClient;
  let channelId: string;
  let contact: Contact;
  let teamId: string;
  const conv = (overrides = {}) =>
    fx.createConversation(
      t.prisma,
      { organizationId: owner.organizationId, channelId, contactId: contact.id },
      overrides,
    );
  const row = (id: string) => t.prisma.conversation.findUniqueOrThrow({ where: { id } });

  beforeAll(async () => {
    const suite = await fx.bootInboxSuite(t, fx.createFakeMessaging());
    ({ owner, agent, manager, channelId, contact } = suite);
    asOwner = fx.apiClient(t, owner.headers);
    const team = await t.prisma.team.create({
      data: {
        organizationId: owner.organizationId,
        name: 'Escalations',
        members: { create: [{ userId: agent.userId, isLead: true }, { userId: manager.userId }] },
      },
    });
    teamId = team.id;
  });

  afterAll(async () => {
    await t.close();
  });

  it('flags first response and resolution breaches, notifies, reports and restarts clocks', async () => {
    const past = new Date(Date.now() - 60_000);
    const breached = await conv({ slaDueAt: past, assigneeId: agent.userId });
    const late = await conv({
      status: 'PENDING',
      resolutionDueAt: past,
      assigneeId: manager.userId,
      teamId,
    });
    const sla = t.app.get(ConversationSlaService);
    expect(await sla.flagBreaches()).toBeGreaterThanOrEqual(1);
    expect(await sla.flagResolutionBreaches()).toBe(1);
    expect(await sla.flagResolutionBreaches()).toBe(0);
    const first = await row(breached.id);
    expect(first.firstResponseBreachedAt).not.toBeNull();
    expect((first.metadata as { slaBreachedAt?: string }).slaBreachedAt).toBeDefined();
    expect((await row(late.id)).resolutionBreachedAt).not.toBeNull();
    const notified = await t.prisma.notification.findMany({
      where: { type: 'conversation.resolution_sla_breached' },
    });
    expect(notified.map((n) => n.userId).sort()).toEqual([agent.userId, manager.userId].sort());
    const metrics = await asOwner.get('/inbox/metrics');
    expect(metrics).toMatchObject({ resolutionBreached: 1 });
    expect(metrics.breached).toBeGreaterThanOrEqual(1);

    // The resolution clock starts on creation and restarts when an agent reopens.
    await asOwner.put('/inbox/settings', { resolutionSlaMinutes: 60 });
    const fresh = await fx.createContact(t.prisma, owner.organizationId);
    const core = t.app.get(ConversationsCoreService);
    const opened = await core.findOrOpen(owner.organizationId, channelId, fresh.id);
    expect(opened.resolutionDueAt!.getTime()).toBeGreaterThan(Date.now() + 59 * 60_000);
    const resolved = await conv({ status: 'RESOLVED', resolvedAt: new Date() });
    const reopened = await asOwner.patch(`/conversations/${resolved.id}`, { status: 'OPEN' });
    expect(new Date(reopened.resolutionDueAt as string).getTime()).toBeGreaterThan(Date.now());
  });

  it('writes snoozes to the column and reopens expired snoozes from the cron', async () => {
    const past = new Date(Date.now() - 1000).toISOString();
    const c = await conv({ assigneeId: agent.userId });
    const body = { status: 'SNOOZED', snoozedUntil: past };
    expect(await asOwner.patch(`/conversations/${c.id}`, body)).toMatchObject(body);
    const legacy = await conv({ status: 'SNOOZED', metadata: { snoozedUntil: past } });
    const later = await conv({ status: 'SNOOZED', snoozedUntil: new Date(Date.now() + 3600_000) });
    expect(await t.app.get(ConversationSnoozeService).reopenExpired()).toBe(2);
    const cleared = expect.not.objectContaining({ snoozedUntil: expect.anything() });
    for (const id of [c.id, legacy.id]) {
      expect(await row(id)).toMatchObject({
        status: 'OPEN',
        snoozedUntil: null,
        metadata: cleared,
      });
    }
    expect((await row(later.id)).status).toBe('SNOOZED');
    const notice = await t.prisma.notification.findFirst({
      where: { type: 'conversation.snooze_expired' },
    });
    expect(notice).toMatchObject({ userId: agent.userId, data: { conversationId: c.id } });
  });
});
