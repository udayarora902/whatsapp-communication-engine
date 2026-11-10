import { InjectQueue } from '@nestjs/bullmq';
import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  ActorType,
  Channel,
  Contact,
  Conversation,
  Message,
  MessageDirection,
  MessageStatus,
  OptInStatus,
  Prisma,
  ProviderKind,
  TemplateStatus,
  UsageMeter,
} from '@prisma/client';
import { Queue } from 'bullmq';
import {
  DomainError,
  NotFoundDomainError,
  ValidationDomainError,
} from '../../common/errors/domain.errors';
import { normalizePhone } from '../../common/utils/phone';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { QUEUES } from '../../infra/queue/queue-names';
import { StorageService } from '../../infra/storage/storage.service';
import { UsageService } from '../billing/usage.service';
import { asRecord } from '../channels/channel-credentials.service';
import { ChannelsService } from '../channels/channels.service';
import { ContactsService } from '../contacts/contacts.service';
import { validateTemplateParameters } from '../templates/template-variables';
import { TemplatesService } from '../templates/templates.service';
import { ConversationsCoreService } from './conversations-core.service';
import { OutboundMessagePort, SendMessageInput } from './messaging.contracts';
import { assertContentForType, bodyFor, CAPABILITY_FOR_TYPE, payloadFor } from './outbound-content';
import { isWithinServiceWindow } from './service-window';

export interface MessageSendJobData {
  messageId: string;
  organizationId: string;
}

@Injectable()
export class MessagingService implements OutboundMessagePort {
  private readonly logger = new Logger(MessagingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly channels: ChannelsService,
    private readonly contacts: ContactsService,
    private readonly conversations: ConversationsCoreService,
    private readonly templates: TemplatesService,
    private readonly storage: StorageService,
    private readonly usage: UsageService,
    @InjectQueue(QUEUES.MESSAGE_SEND) private readonly queue: Queue<MessageSendJobData>,
  ) {}

  async enqueue(input: SendMessageInput): Promise<Message> {
    const organizationId = input.organizationId;
    if (input.idempotencyKey) {
      const existing = await this.prisma.message.findUnique({
        where: {
          organizationId_idempotencyKey: { organizationId, idempotencyKey: input.idempotencyKey },
        },
      });
      if (existing) {
        return existing;
      }
    }
    assertContentForType(input);
    // Checked before any row is written so a blocked send leaves no queued message behind.
    // Idempotent replays above return early and are never blocked.
    await this.usage.assertWithinLimit(organizationId, UsageMeter.MESSAGES_SENT, 1);
    const channel = await this.channels.requireConnected(
      organizationId,
      input.channelId,
      CAPABILITY_FOR_TYPE[input.type],
    );
    const contact = await this.resolveContact(input);
    await this.assertConsent(input, contact);
    const conversation = await this.resolveConversation(input, contact);
    this.assertServiceWindow(input, channel, conversation);
    const templateId = await this.resolveTemplate(input, channel);
    if (input.media?.storageKey) {
      this.assertTenantMedia(organizationId, input.media.storageKey);
    }

    let message: Message;
    try {
      message = await this.prisma.message.create({
        data: {
          organizationId,
          channelId: channel.id,
          conversationId: conversation.id,
          contactId: contact.id,
          provider: channel.provider,
          direction: MessageDirection.OUTBOUND,
          type: input.type,
          status: MessageStatus.QUEUED,
          body: bodyFor(input),
          payload: payloadFor(input) as Prisma.InputJsonValue,
          mediaKey: input.media?.storageKey,
          mediaMimeType: input.media?.mimeType,
          templateId,
          campaignId: input.campaignId,
          executionId: input.executionId,
          senderUserId: input.senderUserId,
          senderType: input.senderType ?? (input.senderUserId ? ActorType.USER : ActorType.SYSTEM),
          idempotencyKey: input.idempotencyKey,
        },
      });
    } catch (error) {
      // Two concurrent requests with the same key: the loser returns the winner's row.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002' &&
        input.idempotencyKey
      ) {
        const existing = await this.prisma.message.findUnique({
          where: {
            organizationId_idempotencyKey: { organizationId, idempotencyKey: input.idempotencyKey },
          },
        });
        if (existing) {
          return existing;
        }
      }
      throw error;
    }
    await this.queue.add('send', { messageId: message.id, organizationId }, { jobId: message.id });
    this.logger.debug({ messageId: message.id, channelId: channel.id }, 'Outbound message queued');
    return message;
  }

  private async resolveContact(input: SendMessageInput): Promise<Contact> {
    if (input.contactId) {
      const contact = await this.prisma.contact.findFirst({
        where: { id: input.contactId, organizationId: input.organizationId, deletedAt: null },
      });
      if (!contact) {
        throw new NotFoundDomainError('Contact', input.contactId);
      }
      return contact;
    }
    if (!input.phoneE164) {
      throw new ValidationDomainError('Either contactId or phoneE164 is required');
    }
    const phone = normalizePhone(input.phoneE164);
    return this.contacts.findOrCreateByPhone(input.organizationId, phone, { source: 'api' });
  }

  private async assertConsent(input: SendMessageInput, contact: Contact): Promise<void> {
    if (!input.skipConsentCheck && contact.optInStatus === OptInStatus.OPTED_OUT) {
      throw new DomainError(
        'CONTACT_OPTED_OUT',
        'Contact has opted out of messaging',
        HttpStatus.UNPROCESSABLE_ENTITY,
        {
          contactId: contact.id,
        },
      );
    }
    if (await this.contacts.isSuppressed(input.organizationId, contact.phoneE164)) {
      throw new DomainError(
        'CONTACT_SUPPRESSED',
        'Contact is on the suppression list',
        HttpStatus.UNPROCESSABLE_ENTITY,
        {
          contactId: contact.id,
        },
      );
    }
  }

  private async resolveConversation(
    input: SendMessageInput,
    contact: Contact,
  ): Promise<Conversation> {
    if (input.conversationId) {
      const conversation = await this.prisma.conversation.findFirst({
        where: {
          id: input.conversationId,
          organizationId: input.organizationId,
          channelId: input.channelId,
        },
      });
      if (!conversation) {
        throw new NotFoundDomainError('Conversation', input.conversationId);
      }
      if (conversation.contactId !== contact.id) {
        throw new ValidationDomainError('Conversation does not belong to the given contact');
      }
      return conversation;
    }
    return this.conversations.findOrOpen(input.organizationId, input.channelId, contact.id);
  }

  private assertServiceWindow(
    input: SendMessageInput,
    channel: Channel,
    conversation: Conversation,
  ): void {
    if (input.type === 'TEMPLATE') {
      return;
    }
    const settings = asRecord(channel.settings);
    if (channel.provider === ProviderKind.MOCK && settings.ignoreServiceWindow === true) {
      return;
    }
    if (!isWithinServiceWindow(conversation)) {
      throw new DomainError(
        'SERVICE_WINDOW_CLOSED',
        'The 24 hour customer service window is closed; send an approved template instead',
        HttpStatus.UNPROCESSABLE_ENTITY,
        {
          conversationId: conversation.id,
          lastInboundAt: conversation.lastInboundAt?.toISOString() ?? null,
        },
      );
    }
  }

  private async resolveTemplate(
    input: SendMessageInput,
    channel: Channel,
  ): Promise<string | undefined> {
    if (input.type !== 'TEMPLATE' || !input.template) {
      return undefined;
    }
    const template = await this.templates.findByName(
      input.organizationId,
      channel.id,
      input.template.name,
      input.template.language,
    );
    if (!template) {
      throw new NotFoundDomainError(
        'Template',
        `${input.template.name}/${input.template.language}`,
      );
    }
    if (template.status !== TemplateStatus.APPROVED) {
      throw new DomainError(
        'TEMPLATE_NOT_APPROVED',
        `Template is ${template.status.toLowerCase()}`,
        HttpStatus.UNPROCESSABLE_ENTITY,
        {
          templateId: template.id,
          status: template.status,
        },
      );
    }
    const validation = validateTemplateParameters(template.components, input.template.components);
    if (!validation.ok) {
      throw new DomainError(
        'TEMPLATE_PARAM_MISMATCH',
        'Template parameters do not match the template',
        HttpStatus.UNPROCESSABLE_ENTITY,
        {
          errors: validation.errors,
        },
      );
    }
    return template.id;
  }

  private assertTenantMedia(organizationId: string, storageKey: string): void {
    try {
      this.storage.assertTenantKey(organizationId, storageKey);
    } catch {
      throw new ValidationDomainError('media.storageKey does not belong to this organization');
    }
  }
}
