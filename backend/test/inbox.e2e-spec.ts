import { randomUUID } from 'node:crypto';
import { Contact } from '@prisma/client';
import { DomainEventPublisher } from '../src/common/events/domain-event.publisher';
import { EVENTS } from '../src/common/events/event-names';
import { ConversationSlaService } from '../src/modules/inbox/conversation-sla.service';
import { ConversationsService } from '../src/modules/inbox/conversations.service';
import * as fx from './utils/inbox-fixtures';
import { TestApp, TestTenant } from './utils/test-app';

const ids = (body: Record<string, unknown>) =>
  (body.items as Array<{ id: string }>).map((c) => c.id);

describe('Inbox (e2e)', () => {
  const t = new TestApp();
  const messaging = fx.createFakeMessaging();
  let owner: TestTenant;
  let agent: fx.InvitedMember;
  let manager: fx.InvitedMember;
  let [asOwner, asAgent, asManager]: fx.ApiClient[] = [];
  let channelId: string;
  let contact: Contact;
  let port: number;
  const conv = (overrides = {}) =>
    fx.createConversation(
      t.prisma,
      { organizationId: owner.organizationId, channelId, contactId: contact.id },
      overrides,
    );

  const row = (id: string) => t.prisma.conversation.findUniqueOrThrow({ where: { id } });

  beforeAll(async () => {
    ({ owner, agent, manager, channelId, contact, port } = await fx.bootInboxSuite(t, messaging));
    [asOwner, asAgent, asManager] = [owner, agent, manager].map((u) => fx.apiClient(t, u.headers));
  });

  afterAll(async () => {
    await t.close();
  });

  it('lists, filters, searches and paginates conversations with previews', async () => {
    const other = await fx.createContact(t.prisma, owner.organizationId, {
      fullName: 'Zed Unique',
      firstName: 'Zed',
    });
    const old = await conv({ lastMessageAt: new Date(Date.now() - 60_000), unreadCount: 0 });
    const fresh = await conv({ status: 'PENDING', contactId: other.id });
    await conv({
      status: 'RESOLVED',
      lastMessageAt: new Date(Date.now() - 120_000),
      unreadCount: 0,
    });
    await fx.createInboundMessage(t.prisma, fresh, 'latest preview');

    const all = await asOwner.get('/conversations');
    expect(ids(all).slice(0, 2)).toEqual([fresh.id, old.id]);
    const first = (all.items as Array<Record<string, Record<string, unknown>>>)[0];
    expect(first.lastMessage.body).toBe('latest preview');
    expect(first.contact.fullName).toBe('Zed Unique');

    const filtered = await asOwner.get(
      '/conversations?status=OPEN,PENDING&unreadOnly=true&assigneeId=unassigned',
    );
    expect(ids(filtered)).toEqual([fresh.id]);
    expect(ids(await asOwner.get('/conversations?search=zed'))).toEqual([fresh.id]);

    const page1 = await asOwner.get('/conversations?limit=1');
    expect(page1.hasMore).toBe(true);
    const page2 = await asOwner.get(`/conversations?limit=1&cursor=${page1.nextCursor}`);
    expect(ids(page2)).toEqual([old.id]);

    const detail = await asOwner.get(`/conversations/${old.id}`);
    expect(detail.contact).toMatchObject({
      consent: { status: 'OPTED_IN' },
      tags: [],
      notesCount: 0,
    });
    expect(detail.assignments).toEqual([]);
    await t.prisma.conversation.deleteMany({ where: { organizationId: owner.organizationId } });
  });

  it('replies through messaging, sets firstResponseAt and auto assigns the agent', async () => {
    const c = await conv();
    const res = await asOwner.post(`/conversations/${c.id}/messages`, {
      type: 'TEXT',
      text: 'Hello from the inbox',
    });
    expect(res.status).toBe('QUEUED');
    expect(messaging.calls[messaging.calls.length - 1]).toMatchObject({
      conversationId: c.id,
      senderUserId: owner.userId,
      senderType: 'USER',
    });
    const after = await row(c.id);
    expect(after.firstResponseAt).not.toBeNull();
    expect(after).toMatchObject({ unreadCount: 0, assigneeId: owner.userId, version: 2 });
  });

  it('rejects free form replies outside the service window but allows templates', async () => {
    const c = await conv({ lastInboundAt: new Date(Date.now() - 25 * 3600 * 1000) });
    const res = await asOwner.post(
      `/conversations/${c.id}/messages`,
      { type: 'TEXT', text: 'late' },
      422,
    );
    expect((res.error as { code: string }).code).toBe('SERVICE_WINDOW_CLOSED');
    await asOwner.post(`/conversations/${c.id}/messages`, {
      type: 'TEMPLATE',
      template: { name: 'followup', language: 'en' },
    });
  });

  it('assigns with history, bumps the version and detects stale concurrent assigns', async () => {
    const c = await conv();
    const first = await asOwner.post(
      `/conversations/${c.id}/assign`,
      { assigneeId: agent.userId, reason: 'triage' },
      200,
    );
    expect(first).toMatchObject({ assigneeId: agent.userId, version: 2 });
    const second = await asOwner.post(
      `/conversations/${c.id}/assign`,
      { assigneeId: owner.userId, expectedVersion: 2 },
      200,
    );
    expect(second.version).toBe(3);
    const detail = await asOwner.get(`/conversations/${c.id}`);
    const history = detail.assignments as Array<{ unassignedAt: string | null }>;
    expect(history).toHaveLength(2);
    expect(history[0].unassignedAt).toBeNull();
    expect(history[1].unassignedAt).not.toBeNull();

    const stale = await asOwner.post(
      `/conversations/${c.id}/assign`,
      { assigneeId: agent.userId, expectedVersion: 2 },
      409,
    );
    expect((stale.error as { code: string }).code).toBe('CONVERSATION_CHANGED');

    const service = t.app.get(ConversationsService);
    const results = await Promise.allSettled([
      service.assign(owner.organizationId, c.id, { assigneeId: agent.userId, expectedVersion: 3 }),
      service.assign(owner.organizationId, c.id, { assigneeId: owner.userId, expectedVersion: 3 }),
    ]);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    await asAgent.post(`/conversations/${c.id}/assign`, {}, 403);
    const invalid = await asOwner.post(
      `/conversations/${c.id}/assign`,
      { assigneeId: randomUUID() },
      422,
    );
    expect((invalid.error as { code: string }).code).toBe('VALIDATION_FAILED');
  });

  it('limits support agents to their own, unassigned and team conversations', async () => {
    const mine = await conv({ assigneeId: agent.userId });
    const theirs = await conv({ assigneeId: owner.userId });
    const free = await conv();
    const visible = ids(await asAgent.get('/conversations'));
    expect(visible).toEqual(expect.arrayContaining([mine.id, free.id]));
    expect(visible).not.toContain(theirs.id);
    await asAgent.get(`/conversations/${theirs.id}`, 404);
    await asAgent.get(`/conversations/${mine.id}`);
    expect(ids(await asManager.get('/conversations'))).toContain(theirs.id);
  });

  it('manages teams and routes handovers round robin through the default team', async () => {
    const team = await asOwner.post('/teams', {
      name: 'Support',
      assignmentStrategy: 'ROUND_ROBIN',
    });
    const teamId = team.id as string;
    await asOwner.post(`/teams/${teamId}/members`, { userId: agent.userId }, 200);
    await asOwner.post(`/teams/${teamId}/members`, { userId: manager.userId }, 200);
    const lead = await asOwner.put(`/teams/${teamId}/lead`, { userId: agent.userId });
    const members = lead.members as Array<{ userId: string; isLead: boolean }>;
    expect(members.find((m) => m.userId === agent.userId)?.isLead).toBe(true);
    await asOwner.patch(`/teams/${teamId}`, { description: 'Tier 1' });
    await asAgent.post('/teams', { name: 'Nope' }, 403);
    const settings = await asOwner.put('/inbox/settings', {
      defaultTeamId: teamId,
      firstResponseSlaMinutes: 1,
    });
    expect(settings.defaultTeamId).toBe(teamId);
    expect((await asOwner.get('/inbox/settings')).firstResponseSlaMinutes).toBe(1);

    const a = await conv({ aiHandling: true, priority: 'LOW' });
    const b = await conv({ aiHandling: true, priority: 'URGENT' });
    const ha = await asOwner.post(`/conversations/${a.id}/handover`, { reason: 'angry' }, 200);
    const hb = await asOwner.post(`/conversations/${b.id}/handover`, {}, 200);
    expect(ha).toMatchObject({
      aiHandling: false,
      aiAgentId: null,
      status: 'OPEN',
      priority: 'HIGH',
      teamId,
    });
    expect(hb.priority).toBe('URGENT');
    expect(new Set([ha.assigneeId, hb.assigneeId])).toEqual(
      new Set([agent.userId, manager.userId]),
    );

    const routed = await conv();
    t.app.get(DomainEventPublisher).publish(EVENTS.CONVERSATION_CREATED, owner.organizationId, {
      conversationId: routed.id,
    });
    const assigned = await fx.waitFor(async () => {
      const current = await row(routed.id);
      return current.teamId ? current : null;
    });
    expect(assigned.teamId).toBe(teamId);
    expect(assigned.slaDueAt).not.toBeNull();
  });

  it('flags SLA breaches and reports metrics', async () => {
    const breached = await conv({
      slaDueAt: new Date(Date.now() - 60_000),
      assigneeId: agent.userId,
    });
    expect(await t.app.get(ConversationSlaService).flagBreaches()).toBeGreaterThanOrEqual(1);
    const flagged = await row(breached.id);
    expect(flagged.firstResponseBreachedAt).not.toBeNull();
    expect((flagged.metadata as { slaBreachedAt?: string }).slaBreachedAt).toBeDefined();
    const metrics = await asOwner.get('/inbox/metrics');
    expect(metrics.breached).toBeGreaterThanOrEqual(1);
    expect((metrics.byStatus as Record<string, number>).OPEN).toBeGreaterThan(0);
    expect(metrics.medianFirstResponseSeconds).toBeGreaterThanOrEqual(0);
    const perAgent = metrics.perAgentOpen as Array<{ userId: string }>;
    expect(perAgent.some((a) => a.userId === agent.userId)).toBe(true);
  });

  it('handles labels, notes, status changes and saved reply rendering', async () => {
    const c = await conv();
    const label = await asOwner.post('/conversation-labels', { name: 'VIP', color: '#ff0000' });
    await asOwner.post(`/conversations/${c.id}/labels`, { labelIds: [label.id] }, 200);
    expect(ids(await asOwner.get(`/conversations?labelIds=${label.id}`))).toEqual([c.id]);
    await asOwner.delete(`/conversations/${c.id}/labels`, { labelIds: [label.id] }, 200);
    await asAgent.post('/conversation-labels', { name: 'x' }, 403);

    const note = await asAgent.post(`/conversations/${c.id}/notes`, { body: 'call back' });
    await asManager.patch(`/conversations/${c.id}/notes/${note.id}`, { body: 'x' });
    await asAgent.patch(`/conversations/${c.id}/notes/${note.id}`, { body: 'done' });
    const notes = (await asOwner.get(`/conversations/${c.id}/notes`)) as unknown as Array<{
      body: string;
    }>;
    expect(notes[0].body).toBe('done');
    await asOwner.delete(`/conversations/${c.id}/notes/${note.id}`);

    const resolved = await asOwner.patch(`/conversations/${c.id}`, { status: 'RESOLVED' });
    expect(resolved.resolvedAt).not.toBeNull();
    await asOwner.patch(`/conversations/${c.id}`, { status: 'SNOOZED' }, 400);
    await asOwner.post(`/conversations/${c.id}/read`, {}, 200);

    const saved = await asOwner.post('/saved-replies', {
      shortcut: 'hi',
      title: 'Greeting',
      body: 'Hi {{firstName}}, this is {{agent.name}}',
    });
    const rendered = await asOwner.get(`/saved-replies/${saved.id}/render?conversationId=${c.id}`);
    expect(rendered.rendered).toBe('Hi Asha, this is Test User');
    await asAgent.post('/saved-replies', { shortcut: 'no', title: 'x', body: 'y' }, 403);
  });

  it('delivers realtime conversation updates over socket.io and rejects bad tokens', async () => {
    const c = await conv();
    const auth = { token: owner.accessToken, organizationId: owner.organizationId };
    const ok = await fx.connectInboxSocket(port, auth);
    expect(ok.error).toBeUndefined();
    const received = new Promise<{ id: string }>((resolve) =>
      ok.socket.once('conversation.updated', resolve),
    );
    t.app.get(DomainEventPublisher).publish(EVENTS.CONVERSATION_UPDATED, owner.organizationId, {
      conversationId: c.id,
    });
    expect((await received).id).toBe(c.id);
    ok.socket.close();
    const bad = await fx.connectInboxSocket(port, { ...auth, token: 'not-a-token' });
    expect(bad.error?.message).toBe('UNAUTHORIZED');
    bad.socket.close();
  });
});
