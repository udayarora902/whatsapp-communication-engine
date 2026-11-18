import { randomUUID } from 'node:crypto';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DomainEventPublisher } from '../src/common/events/domain-event.publisher';
import { DomainEvent, EVENTS } from '../src/common/events/event-names';
import { inviteAndAccept, register } from './utils/security-helpers';
import { TestApp, TestTenant } from './utils/test-app';

export const PHONE = '+15550100001';
export const ALLOWED_ORIGIN = 'https://a.brand.io';

export interface ConversationIds {
  contactId: string;
  conversationId: string;
}

// Shared setup for the growth suites: two tenants, channels with display numbers, a read only
// member and a recorder for growth.* events.
export class GrowthHarness {
  readonly t = new TestApp();
  a!: TestTenant;
  b!: TestTenant;
  readOnlyHeaders!: Record<string, string>;
  channelId!: string;
  channelB!: string;
  readonly growthEvents: DomainEvent[] = [];

  async setup(): Promise<void> {
    await this.t.init();
    await this.t.resetDatabase();
    this.a = await this.t.createTenant({ organizationName: 'Growth A' });
    this.b = await this.t.createTenant({ organizationName: 'Growth B' });
    this.channelId = await this.channelWithPhone(this.a.organizationId, '+1 555-010-0001');
    this.channelB = await this.channelWithPhone(this.b.organizationId, '+15550100002');
    const email = `ro-${Date.now()}@example.com`;
    const member = await register(this.t, email);
    await inviteAndAccept(this.t, this.a.headers, email, member.accessToken, 'read_only');
    this.readOnlyHeaders = {
      authorization: `Bearer ${member.accessToken}`,
      'x-organization-id': this.a.organizationId,
    };
    this.t.app
      .get(EventEmitter2)
      .on('growth.*', (event: DomainEvent) => this.growthEvents.push(event));
  }

  async channelWithPhone(organizationId: string, phone: string): Promise<string> {
    const externalId = `mock-${randomUUID().slice(0, 8)}`;
    const channel = await this.t.prisma.channel.create({
      data: {
        organizationId,
        type: 'WHATSAPP',
        provider: 'MOCK',
        name: 'Growth channel',
        status: 'CONNECTED',
        externalId,
        whatsappAccount: {
          create: {
            organizationId,
            phoneNumbers: {
              create: { phoneNumberId: externalId, displayPhoneNumber: phone, isDefault: true },
            },
          },
        },
      },
    });
    return channel.id;
  }

  async conversation(
    organizationId: string,
    channel: string,
    phone: string,
  ): Promise<ConversationIds> {
    const contact = await this.t.prisma.contact.create({
      data: { organizationId, phoneE164: phone, source: 'whatsapp_inbound' },
    });
    const conv = await this.t.prisma.conversation.create({
      data: { organizationId, channelId: channel, contactId: contact.id },
    });
    return { contactId: contact.id, conversationId: conv.id };
  }

  receive(organizationId: string, ids: ConversationIds, text: string, messageId = randomUUID()) {
    return this.t.app
      .get(DomainEventPublisher)
      .publishAsync(EVENTS.MESSAGE_RECEIVED, organizationId, {
        messageId,
        ...ids,
        type: 'TEXT',
        text,
      });
  }
}
