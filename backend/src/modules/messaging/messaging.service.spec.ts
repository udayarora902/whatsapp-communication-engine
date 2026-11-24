import { ChannelStatus, OptInStatus, ProviderKind } from '@prisma/client';
import { MessagingService } from './messaging.service';

function build(
  overrides: { optInStatus?: OptInStatus; suppressed?: boolean; lastInboundAt?: Date | null } = {},
) {
  const contact = {
    id: 'contact-1',
    phoneE164: '+919876543210',
    optInStatus: overrides.optInStatus ?? OptInStatus.OPTED_IN,
  };
  const conversation = {
    id: 'conv-1',
    contactId: 'contact-1',
    lastInboundAt: overrides.lastInboundAt === undefined ? new Date() : overrides.lastInboundAt,
  };
  const channel = {
    id: 'chan-1',
    provider: ProviderKind.MOCK,
    status: ChannelStatus.CONNECTED,
    settings: {},
  };
  const prisma = {
    message: {
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockImplementation(({ data }) => Promise.resolve({ id: 'msg-1', ...data })),
    },
    contact: { findFirst: jest.fn() },
    conversation: { findFirst: jest.fn() },
  };
  const channels = { requireConnected: jest.fn().mockResolvedValue(channel) };
  const contacts = {
    findOrCreateByPhone: jest.fn().mockResolvedValue(contact),
    isSuppressed: jest.fn().mockResolvedValue(overrides.suppressed ?? false),
  };
  const conversations = { findOrOpen: jest.fn().mockResolvedValue(conversation) };
  const templates = { prepare: jest.fn().mockResolvedValue(undefined) };
  const rich = { prepare: jest.fn() };
  const storage = { assertTenantKey: jest.fn() };
  const queue = { add: jest.fn().mockResolvedValue({}) };
  const usage = { assertWithinLimit: jest.fn().mockResolvedValue(undefined) };
  const service = new MessagingService(
    prisma as never,
    channels as never,
    contacts as never,
    conversations as never,
    templates as never,
    rich as never,
    storage as never,
    usage as never,
    queue as never,
  );
  return { service, prisma, contacts, conversations, queue, usage, rich, channels };
}

const base = { organizationId: 'org-1', channelId: 'chan-1', type: 'TEXT' as const, text: 'hi' };

describe('MessagingService.enqueue', () => {
  it('resolves a contact by normalized phone and queues a send job keyed by message id', async () => {
    const { service, contacts, queue, prisma } = build();
    const message = await service.enqueue({ ...base, phoneE164: '98765 43210' });
    expect(contacts.findOrCreateByPhone).toHaveBeenCalledWith('org-1', '+919876543210', {
      source: 'api',
    });
    expect(prisma.message.create.mock.calls[0][0].data).toMatchObject({
      status: 'QUEUED',
      contactId: 'contact-1',
    });
    expect(queue.add).toHaveBeenCalledWith(
      'send',
      { messageId: 'msg-1', organizationId: 'org-1' },
      { jobId: 'msg-1' },
    );
    expect(message.id).toBe('msg-1');
  });

  it('returns the existing message for a repeated idempotency key without enqueueing', async () => {
    const { service, prisma, queue } = build();
    prisma.message.findUnique.mockResolvedValue({ id: 'existing' });
    const message = await service.enqueue({
      ...base,
      phoneE164: '+919876543210',
      idempotencyKey: 'k1',
    });
    expect(message.id).toBe('existing');
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('checks the monthly message allowance before persisting and blocks when exceeded', async () => {
    const { service, prisma, queue, usage } = build();
    await service.enqueue({ ...base, phoneE164: '+919876543210' });
    expect(usage.assertWithinLimit).toHaveBeenCalledWith('org-1', 'MESSAGES_SENT', 1);
    usage.assertWithinLimit.mockRejectedValueOnce(
      Object.assign(new Error('limit'), { code: 'USAGE_LIMIT_EXCEEDED' }),
    );
    prisma.message.create.mockClear();
    queue.add.mockClear();
    await expect(service.enqueue({ ...base, phoneE164: '+919876543210' })).rejects.toMatchObject({
      code: 'USAGE_LIMIT_EXCEEDED',
    });
    expect(prisma.message.create).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('does not charge the allowance for idempotent replays', async () => {
    const { service, prisma, usage } = build();
    prisma.message.findUnique.mockResolvedValue({ id: 'existing' });
    await service.enqueue({ ...base, phoneE164: '+919876543210', idempotencyKey: 'k2' });
    expect(usage.assertWithinLimit).not.toHaveBeenCalled();
  });

  it('rejects opted out contacts unless the consent check is skipped', async () => {
    const { service } = build({ optInStatus: OptInStatus.OPTED_OUT });
    await expect(service.enqueue({ ...base, phoneE164: '+919876543210' })).rejects.toMatchObject({
      code: 'CONTACT_OPTED_OUT',
    });
    await expect(
      service.enqueue({ ...base, phoneE164: '+919876543210', skipConsentCheck: true }),
    ).resolves.toBeDefined();
  });

  it('rejects suppressed contacts', async () => {
    const { service } = build({ suppressed: true });
    await expect(service.enqueue({ ...base, phoneE164: '+919876543210' })).rejects.toMatchObject({
      code: 'CONTACT_SUPPRESSED',
    });
  });

  it('rejects free form messages outside the service window', async () => {
    const { service, prisma } = build({ lastInboundAt: null });
    prisma.conversation.findFirst.mockResolvedValue({
      lastInboundAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
    });
    await expect(service.enqueue({ ...base, phoneE164: '+919876543210' })).rejects.toMatchObject({
      code: 'SERVICE_WINDOW_CLOSED',
    });
  });

  it('uses the latest inbound message of the pair when a resolved thread was replaced', async () => {
    // Sending after the customer's conversation was resolved opens a new conversation that has
    // no inbound message yet; the customer wrote an hour ago, so the window is still open.
    const { service, prisma } = build({ lastInboundAt: null });
    prisma.conversation.findFirst.mockResolvedValue({
      lastInboundAt: new Date(Date.now() - 60 * 60 * 1000),
    });
    await expect(service.enqueue({ ...base, phoneE164: '+919876543210' })).resolves.toBeDefined();
    expect(prisma.conversation.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ channelId: 'chan-1', contactId: 'contact-1' }),
      }),
    );
  });
});
