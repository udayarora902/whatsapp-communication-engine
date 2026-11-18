import { randomUUID } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { Contact, Conversation, Message, Prisma, UsageMeter } from '@prisma/client';
import { Socket, io } from 'socket.io-client';
import request from 'supertest';
import { DomainEventPublisher } from '../../src/common/events/domain-event.publisher';
import { EVENTS } from '../../src/common/events/event-names';
import { periodKey } from '../../src/common/utils/slug';
import { PrismaService } from '../../src/infra/prisma/prisma.service';
import { BillingService } from '../../src/modules/billing/billing.service';
import { ContactsService } from '../../src/modules/contacts/contacts.service';
import { SendMessageInput } from '../../src/modules/messaging/messaging.contracts';
import { ConversationsCoreService } from '../../src/modules/messaging/conversations-core.service';
import { MessagingService } from '../../src/modules/messaging/messaging.service';
import { TestApp, TestTenant } from './test-app';

export interface FakeMessaging {
  calls: SendMessageInput[];
  enqueue: (input: SendMessageInput) => Promise<Message>;
}

// Records every outbound request and hands back a queued message without touching a provider.
export function createFakeMessaging(): FakeMessaging {
  const calls: SendMessageInput[] = [];
  return {
    calls,
    enqueue: async (input) => {
      calls.push(input);
      const { organizationId, channelId, type } = input;
      const now = new Date();
      return {
        ...{ id: randomUUID(), organizationId, channelId, type, provider: 'MOCK', payload: {} },
        conversationId: input.conversationId ?? randomUUID(),
        contactId: input.contactId ?? randomUUID(),
        ...{ direction: 'OUTBOUND', status: 'QUEUED', body: input.text ?? null, attemptCount: 0 },
        senderUserId: input.senderUserId ?? null,
        senderType: input.senderType ?? 'USER',
        ...{ createdAt: now, updatedAt: now },
      } as unknown as Message;
    },
  };
}

export const fakeContacts = {
  buildTemplateContext: (contact: Contact): Record<string, unknown> => ({
    contact: { firstName: contact.firstName ?? 'Friend', phone: contact.phoneE164 },
    firstName: contact.firstName ?? 'Friend',
  }),
};

export function createContact(
  prisma: PrismaService,
  organizationId: string,
  overrides: Partial<Prisma.ContactUncheckedCreateInput> = {},
): Promise<Contact> {
  const suffix = Math.floor(Math.random() * 1_000_000_000)
    .toString()
    .padStart(9, '0');
  return prisma.contact.create({
    data: {
      organizationId,
      phoneE164: `+91${suffix.slice(0, 10).padEnd(10, '7')}`,
      firstName: 'Asha',
      lastName: 'Rao',
      fullName: 'Asha Rao',
      email: `asha-${suffix}@example.com`,
      optInStatus: 'OPTED_IN',
      ...overrides,
    },
  });
}

export function createConversation(
  prisma: PrismaService,
  base: { organizationId: string; channelId: string; contactId: string },
  overrides: Partial<Prisma.ConversationUncheckedCreateInput> = {},
): Promise<Conversation> {
  const now = new Date();
  return prisma.conversation.create({
    data: {
      ...base,
      status: 'OPEN',
      lastMessageAt: now,
      lastInboundAt: now,
      unreadCount: 1,
      ...overrides,
    },
  });
}

export async function createInboundMessage(
  prisma: PrismaService,
  conversation: Conversation,
  body: string,
): Promise<Message> {
  return prisma.message.create({
    data: {
      organizationId: conversation.organizationId,
      channelId: conversation.channelId,
      conversationId: conversation.id,
      contactId: conversation.contactId,
      provider: 'MOCK',
      direction: 'INBOUND',
      type: 'TEXT',
      status: 'RECEIVED',
      body,
      senderType: 'SYSTEM',
    },
  });
}

export interface InboundInput {
  text?: string;
  reply?: { kind: 'button' | 'list'; id: string; title: string };
  times?: number;
}

// Stores, touches (possibly reopening) and publishes an inbound message, awaiting all listeners.
export async function receiveInbound(t: TestApp, c: Conversation, input: InboundInput = {}) {
  const { reply, text = null } = input;
  const interactive = reply ? { type: `${reply.kind}_reply`, [`${reply.kind}_reply`]: reply } : {};
  const { organizationId, channelId, contactId } = c;
  const message = await t.prisma.message.create({
    data: {
      organizationId,
      channelId,
      contactId,
      conversationId: c.id,
      provider: 'MOCK',
      direction: 'INBOUND',
      status: 'RECEIVED',
      type: reply ? 'INTERACTIVE' : 'TEXT',
      body: text,
      senderType: 'USER',
      payload: reply ? { interactive } : {},
    },
  });
  await t.app.get(ConversationsCoreService).touchForMessage(c.id, message);
  const payload = { messageId: message.id, conversationId: c.id, contactId, channelId, text };
  const event = { ...payload, type: message.type, reply: reply ?? null };
  const publisher = t.app.get(DomainEventPublisher);
  const publish = () => publisher.publishAsync(EVENTS.MESSAGE_RECEIVED, organizationId, event);
  await Promise.all(Array.from({ length: input.times ?? 1 }, publish));
  return message;
}

export interface InvitedMember {
  userId: string;
  accessToken: string;
  headers: Record<string, string>;
}

// Mirrors the invitation flow covered by the auth e2e suite so inbox tests get a real agent.
export async function inviteMember(
  t: TestApp,
  owner: TestTenant,
  email: string,
  role: string,
): Promise<InvitedMember> {
  const invite = await t
    .http()
    .post('/api/v1/members/invitations')
    .set(owner.headers)
    .send({ email, role })
    .expect(201);
  const registration = await t
    .http()
    .post('/api/v1/auth/register')
    .send({ email, password: 'super-secret-password-1', fullName: `Agent ${email}` })
    .expect(201);
  const accessToken = registration.body.tokens.accessToken as string;
  await t
    .http()
    .post('/api/v1/organizations/invitations/accept')
    .set('authorization', `Bearer ${accessToken}`)
    .send({ token: invite.body.token })
    .expect(200);
  return {
    userId: registration.body.user.id as string,
    accessToken,
    headers: { authorization: `Bearer ${accessToken}`, 'x-organization-id': owner.organizationId },
  };
}

export async function waitFor<T>(
  probe: () => Promise<T | null | undefined | false>,
  timeoutMs = 5000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await probe();
    if (value) {
      return value;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('Condition was not met in time');
}

export function connectInboxSocket(
  port: number,
  auth: Record<string, unknown>,
): Promise<{ socket: Socket; error?: Error }> {
  const socket = io(`http://127.0.0.1:${port}/inbox`, {
    auth,
    transports: ['websocket'],
    reconnection: false,
    timeout: 5000,
  });
  return new Promise((resolve) => {
    socket.once('connected', () => resolve({ socket }));
    socket.once('connect_error', (error: Error) => resolve({ socket, error }));
  });
}

type Body = Record<string, unknown>;

// Thin wrapper that keeps the spec readable: every call asserts the status and returns the body.
export function apiClient(t: TestApp, headers: Record<string, string>) {
  const run = (req: request.Test, status: number) =>
    req
      .set(headers)
      .expect(status)
      .then((res) => res.body as Body);
  return {
    get: (path: string, status = 200) => run(t.http().get(`/api/v1${path}`), status),
    post: (path: string, body: Body = {}, status = 201) =>
      run(t.http().post(`/api/v1${path}`).send(body), status),
    patch: (path: string, body: Body, status = 200) =>
      run(t.http().patch(`/api/v1${path}`).send(body), status),
    put: (path: string, body: Body, status = 200) =>
      run(t.http().put(`/api/v1${path}`).send(body), status),
    delete: (path: string, body?: Body, status = 204) =>
      run(t.http().delete(`/api/v1${path}`).send(body), status),
  };
}

export type ApiClient = ReturnType<typeof apiClient>;

// Puts an organization on an active subscription of the given plan and drops the cached snapshot.
export async function moveToPlan(t: TestApp, organizationId: string, planKey: string) {
  const billing = t.app.get(BillingService);
  await billing.ensureSubscription(organizationId);
  const plan = await t.prisma.plan.findUniqueOrThrow({ where: { key: planKey } });
  await t.prisma.subscription.update({
    where: { organizationId },
    data: { planId: plan.id, status: 'ACTIVE', trialEndsAt: null },
  });
  await billing.invalidate(organizationId);
}

// Inserts a ledger row for the current period and clears the Redis mirror so limits re-read it.
export async function recordUsage(
  t: TestApp,
  organizationId: string,
  meter: UsageMeter,
  quantity: number,
) {
  await t.prisma.usageLedgerEntry.create({
    data: { organizationId, meter, quantity, periodKey: periodKey() },
  });
  await t.redis.deleteByPattern(`${t.redis.keyPrefix}:usage:${organizationId}:*`);
}

export interface InboxSuite {
  owner: TestTenant;
  agent: InvitedMember;
  manager: InvitedMember;
  channelId: string;
  contact: Contact;
  port: number;
}

// Boots the app with messaging and contacts faked, listens on a random port for socket tests and
// seeds an owner, a support agent and a support manager who are all online.
export async function bootInboxSuite(t: TestApp, messaging: FakeMessaging): Promise<InboxSuite> {
  await t.init((b) =>
    b
      .overrideProvider(MessagingService)
      .useValue(messaging)
      .overrideProvider(ContactsService)
      .useValue(fakeContacts),
  );
  await t.resetDatabase();
  await t.app.listen(0);
  const port = (t.app.getHttpServer().address() as AddressInfo).port;
  const owner = await t.createTenant({ email: 'inbox-owner@example.com' });
  const channelId = (await t.createMockChannel(owner.organizationId)).id;
  const contact = await createContact(t.prisma, owner.organizationId);
  const agent = await inviteMember(t, owner, 'inbox-agent@example.com', 'support_agent');
  const manager = await inviteMember(t, owner, 'inbox-manager@example.com', 'support_manager');
  await t.prisma.organizationMember.updateMany({
    where: { organizationId: owner.organizationId },
    data: { availability: 'ONLINE' },
  });
  return { owner, agent, manager, channelId, contact, port };
}
