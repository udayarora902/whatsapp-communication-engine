import { Contact, Conversation } from '@prisma/client';
import * as fx from './utils/inbox-fixtures';
import { TestApp, TestTenant } from './utils/test-app';

const ALL_DAY = [{ open: '00:00', close: '24:00' }];
const EVERY_DAY = { mon: ALL_DAY, tue: ALL_DAY, wed: ALL_DAY, thu: ALL_DAY, fri: ALL_DAY };
const WEEK = { ...EVERY_DAY, sat: ALL_DAY, sun: ALL_DAY };
const todayUtc = () => new Date().toISOString().slice(0, 10);
const tomorrowUtc = () => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
};

// Messaging is faked and records every send, so the assertions count sends per idempotency key
// prefix. Events are published with publishAsync, which waits for every listener to finish.
describe('Inbox automations (e2e)', () => {
  const t = new TestApp();
  const messaging = fx.createFakeMessaging();
  let owner: TestTenant;
  let agent: fx.InvitedMember;
  let [asOwner, asAgent]: fx.ApiClient[] = [];
  let channelId: string;
  let contact: Contact;
  let teamId: string;
  const conv = (overrides = {}, contactId = contact.id) =>
    fx.createConversation(
      t.prisma,
      { organizationId: owner.organizationId, channelId, contactId },
      overrides,
    );
  const sends = (prefix: string, conversationId?: string) =>
    messaging.calls.filter(
      (c) =>
        c.idempotencyKey?.startsWith(prefix) &&
        (!conversationId || c.conversationId === conversationId),
    );
  const row = (id: string) => t.prisma.conversation.findUniqueOrThrow({ where: { id } });

  beforeAll(async () => {
    ({ owner, agent, channelId, contact } = await fx.bootInboxSuite(t, messaging));
    [asOwner, asAgent] = [owner, agent].map((u) => fx.apiClient(t, u.headers));
    teamId = (await asOwner.post('/teams', { name: 'Sales' })).id as string;
  });

  afterAll(async () => {
    await t.close();
  });

  it('validates and stores business hours and reports the status', async () => {
    const open = await asAgent.get('/inbox/business-hours/status');
    expect(open).toEqual({ configured: false, timezone: null, open: true, nextOpeningAt: null });
    await asOwner.put(
      '/inbox/settings',
      { businessHours: { weekly: { mon: [{ open: '9' }] } } },
      400,
    );
    await asOwner.put(
      '/inbox/settings',
      { businessHours: { timezone: 'Mars/Base', weekly: {} } },
      422,
    );
    await asOwner.put('/inbox/settings', { awayMessage: { enabled: true, text: ' ' } }, 422);
    await asAgent.put('/inbox/settings', { businessHours: null }, 403);
    const saved = await asOwner.put('/inbox/settings', {
      businessHours: { weekly: WEEK, holidays: [{ date: todayUtc(), name: 'Closed today' }] },
    });
    // Without a timezone the organization timezone applies; switch to UTC for exact assertions.
    expect((saved.businessHours as { timezone: string }).timezone).toBe('Asia/Kolkata');
    await asOwner.put('/inbox/settings', {
      businessHours: {
        timezone: 'UTC',
        weekly: WEEK,
        holidays: [{ date: todayUtc(), name: 'Closed today' }],
      },
    });
    expect(await asAgent.get('/inbox/business-hours/status')).toEqual({
      configured: true,
      timezone: 'UTC',
      open: false,
      nextOpeningAt: tomorrowUtc().toISOString(),
    });
  });

  it('sends one away message per conversation per cooldown, even when handled twice', async () => {
    await asOwner.put('/inbox/settings', {
      awayMessage: { enabled: true, text: 'Hi {{firstName}}, we are closed' },
    });
    const c = await conv();
    await fx.receiveInbound(t, c, { text: 'hello?', times: 2 });
    const away = sends('away:', c.id);
    expect(away).toHaveLength(1);
    expect(away[0]).toMatchObject({
      type: 'TEXT',
      senderType: 'SYSTEM',
      text: 'Hi Asha, we are closed',
    });
    expect(away[0].idempotencyKey).toMatch(new RegExp(`^away:${c.id}:\\d+$`));
    await fx.receiveInbound(t, c, { text: 'anyone there?' });
    expect(sends('away:', c.id)).toHaveLength(1);

    const ai = await conv({ aiHandling: true });
    const online = await conv({ assigneeId: agent.userId });
    for (const skipped of [ai, online]) {
      await fx.receiveInbound(t, skipped, { text: 'hello' });
      expect(sends('away:', skipped.id)).toHaveLength(0);
    }
    await asOwner.put('/inbox/settings', {
      awayMessage: { enabled: true, skipWhenAgentOnline: false },
    });
    await fx.receiveInbound(t, online, { text: 'hello again' });
    expect(sends('away:', online.id)).toHaveLength(1);
  });

  it('greets a contact on their first ever inbound message only', async () => {
    await asOwner.put('/inbox/settings', {
      greetingMessage: { enabled: true, text: 'Welcome {{firstName}}!' },
    });
    const fresh = await fx.createContact(t.prisma, owner.organizationId, { firstName: 'Ravi' });
    const first = await conv({}, fresh.id);
    await fx.receiveInbound(t, first, { text: 'hi', times: 2 });
    expect(sends(`greeting:${fresh.id}`).map((c) => c.text)).toEqual(['Welcome Ravi!']);
    await fx.receiveInbound(t, first, { text: 'second message' });
    expect(sends(`greeting:${fresh.id}`)).toHaveLength(1);
    // The suite contact already has conversations, so it is never greeted.
    await fx.receiveInbound(t, await conv(), { text: 'hi' });
    expect(sends(`greeting:${contact.id}`)).toHaveLength(0);
  });

  describe('keyword auto replies', () => {
    let priceRuleId: string;

    it('manages rules with permissions and rejects unsafe patterns', async () => {
      const body = {
        name: 'Pricing',
        matchType: 'CONTAINS',
        keywords: ['price', 'cost'],
        response: { type: 'TEXT', text: 'Our prices, {{firstName}}: see catalog' },
        actions: { addTags: ['pricing'], assignTeamId: teamId, setPriority: 'HIGH' },
      };
      await asAgent.post('/inbox/auto-replies', body, 403);
      const rule = await asOwner.post('/inbox/auto-replies', body);
      priceRuleId = rule.id as string;
      expect(rule).toMatchObject({
        priority: 100,
        cooldownMinutes: 60,
        isActive: true,
        matchCount: 0,
      });
      const regex = { ...body, name: 'Bad', matchType: 'REGEX', keywords: ['(a+)+$'] };
      const rejected = await asOwner.post('/inbox/auto-replies', regex, 422);
      expect(rejected.error).toMatchObject({ details: { reason: 'catastrophic' } });
      await asOwner.post('/inbox/auto-replies', { ...body, matchType: 'EXACT', keywords: [] }, 422);
      await asOwner.post('/inbox/auto-replies', { ...body, response: { type: 'TEXT' } }, 422);
      const list = await asAgent.get('/inbox/auto-replies');
      expect(list).toMatchObject({ total: 1 });
      const tested = await asAgent.post(
        '/inbox/auto-replies/test',
        { text: 'What is the PRÍCE?' },
        200,
      );
      expect(tested).toMatchObject({ matched: true, rule: { id: priceRuleId } });
      const miss = await asAgent.post('/inbox/auto-replies/test', { text: 'priceless' }, 200);
      expect(miss).toMatchObject({ matched: false, rule: null });
      await asAgent.patch(`/inbox/auto-replies/${priceRuleId}`, { priority: 5 }, 403);
    });

    it('replies once, applies tag, team and priority actions and honours the cooldown', async () => {
      const c = await conv();
      await fx.receiveInbound(t, c, { text: 'what is the príce of shoes', times: 2 });
      const replies = sends(`autoreply:${priceRuleId}:`, c.id);
      expect(replies).toHaveLength(1);
      expect(replies[0]).toMatchObject({
        senderType: 'SYSTEM',
        text: 'Our prices, Asha: see catalog',
      });
      const updated = await row(c.id);
      expect(updated).toMatchObject({ teamId, priority: 'HIGH' });
      const tags = await t.prisma.contactTagAssignment.findMany({
        where: { contactId: contact.id },
        include: { tag: true },
      });
      expect(tags.map((a) => a.tag.name)).toEqual(['pricing']);
      expect((await asOwner.get(`/inbox/auto-replies/${priceRuleId}`)).matchCount).toBe(1);
      await fx.receiveInbound(t, c, { text: 'and the cost?' });
      expect(sends(`autoreply:${priceRuleId}:`, c.id)).toHaveLength(1);
    });

    it('matches button reply ids and skips AI, opted out and human active conversations', async () => {
      const rule = await asOwner.post('/inbox/auto-replies', {
        name: 'Track',
        matchType: 'EXACT',
        keywords: ['track_order'],
        priority: 1,
        cooldownMinutes: 0,
        response: { type: 'INTERACTIVE', interactive: { type: 'button', body: { text: 'Pick' } } },
        actions: { markResolved: true },
      });
      const key = `autoreply:${rule.id as string}:`;
      const reply = { kind: 'button' as const, id: 'track_order', title: 'Track my order' };
      const c = await conv();
      await fx.receiveInbound(t, c, { reply });
      expect(sends(key, c.id)).toHaveLength(1);
      expect(sends(key, c.id)[0]).toMatchObject({ type: 'INTERACTIVE' });
      expect(await row(c.id)).toMatchObject({ status: 'RESOLVED' });

      const ai = await conv({ aiHandling: true });
      const optedOut = await fx.createContact(t.prisma, owner.organizationId, {
        optInStatus: 'OPTED_OUT',
      });
      const blocked = await conv({}, optedOut.id);
      const human = await conv();
      await t.prisma.message.create({
        data: {
          organizationId: owner.organizationId,
          channelId,
          contactId: contact.id,
          conversationId: human.id,
          provider: 'MOCK',
          direction: 'OUTBOUND',
          type: 'TEXT',
          status: 'SENT',
          body: 'I am on it',
          senderType: 'USER',
          senderUserId: agent.userId,
        },
      });
      for (const skipped of [ai, blocked, human]) {
        await fx.receiveInbound(t, skipped, { reply });
        expect(sends(key, skipped.id)).toHaveLength(0);
      }
    });

    it('keeps rules and events inside their tenant', async () => {
      const other = await t.createTenant({ email: 'auto-other@example.com' });
      const asOther = fx.apiClient(t, other.headers);
      await asOther.get(`/inbox/auto-replies/${priceRuleId}`, 404);
      await asOther.patch(`/inbox/auto-replies/${priceRuleId}`, { isActive: false }, 404);
      await asOther.delete(`/inbox/auto-replies/${priceRuleId}`, undefined, 404);
      expect(await asOther.get('/inbox/auto-replies')).toMatchObject({ total: 0 });
      const c = await conv();
      const before = messaging.calls.length;
      // An event claiming another organization must not find this tenant's conversation.
      await fx.receiveInbound(t, { ...c, organizationId: other.organizationId } as Conversation, {
        text: 'price please',
      });
      expect(messaging.calls.length).toBe(before);
      await asOwner.delete(`/inbox/auto-replies/${priceRuleId}`);
      await asOwner.get(`/inbox/auto-replies/${priceRuleId}`, 404);
    });
  });
});
