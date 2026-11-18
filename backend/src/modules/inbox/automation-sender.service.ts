import { Injectable } from '@nestjs/common';
import { ActorType, Contact, Conversation, Message } from '@prisma/client';
import { renderTemplate } from '../../common/utils/template-render';
import { ContactsService } from '../contacts/contacts.service';
import { TemplateComponentInput } from '../messaging/messaging.contracts';
import { MessagingService } from '../messaging/messaging.service';
import { AutoReplyResponse } from './auto-replies.service';

export interface InboundContext {
  organizationId: string;
  messageId: string;
  conversationId: string;
  contactId: string;
  channelId: string | null;
  type: string | null;
  text: string | null;
  reply: { kind: string; id: string | null; title: string | null } | null;
  occurredAt: Date;
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

// Builds the context from a MESSAGE_RECEIVED payload; returns null when required ids are missing.
export function inboundContextFrom(
  organizationId: string,
  payload: Record<string, unknown>,
  occurredAt: string | undefined,
): InboundContext | null {
  const messageId = str(payload.messageId);
  const conversationId = str(payload.conversationId);
  const contactId = str(payload.contactId);
  if (!messageId || !conversationId || !contactId) {
    return null;
  }
  const rawReply = payload.reply;
  let reply: InboundContext['reply'] = null;
  if (rawReply && typeof rawReply === 'object' && !Array.isArray(rawReply)) {
    const record = rawReply as Record<string, unknown>;
    reply = { kind: str(record.kind) ?? 'button', id: str(record.id), title: str(record.title) };
  }
  const parsed = occurredAt ? new Date(occurredAt) : new Date();
  return {
    organizationId,
    messageId,
    conversationId,
    contactId,
    channelId: str(payload.channelId),
    type: str(payload.type),
    text: str(payload.text) ?? str(payload.body),
    reply,
    occurredAt: Number.isFinite(parsed.getTime()) ? parsed : new Date(),
  };
}

// Every automated message goes through MessagingService.enqueue as a SYSTEM sender with a stable
// idempotency key, so a replay of the same automation returns the existing message row.
@Injectable()
export class AutomationSenderService {
  constructor(
    private readonly messaging: MessagingService,
    private readonly contacts: ContactsService,
  ) {}

  render(text: string, contact: Contact): string {
    return renderTemplate(text, this.contacts.buildTemplateContext(contact)).trim();
  }

  sendText(
    conversation: Conversation,
    contact: Contact,
    text: string,
    idempotencyKey: string,
  ): Promise<Message> {
    return this.messaging.enqueue({
      organizationId: conversation.organizationId,
      channelId: conversation.channelId,
      contactId: contact.id,
      conversationId: conversation.id,
      type: 'TEXT',
      text: this.render(text, contact),
      idempotencyKey,
      senderType: ActorType.SYSTEM,
    });
  }

  sendInteractive(
    conversation: Conversation,
    contact: Contact,
    interactive: Record<string, unknown>,
    idempotencyKey: string,
  ): Promise<Message> {
    return this.messaging.enqueue({
      organizationId: conversation.organizationId,
      channelId: conversation.channelId,
      contactId: contact.id,
      conversationId: conversation.id,
      type: 'INTERACTIVE',
      interactive,
      idempotencyKey,
      senderType: ActorType.SYSTEM,
    });
  }

  sendResponse(
    conversation: Conversation,
    contact: Contact,
    response: AutoReplyResponse,
    idempotencyKey: string,
  ): Promise<Message> {
    if (response.type === 'TEXT') {
      return this.sendText(conversation, contact, response.text ?? '', idempotencyKey);
    }
    if (response.type === 'INTERACTIVE') {
      return this.sendInteractive(
        conversation,
        contact,
        response.interactive ?? {},
        idempotencyKey,
      );
    }
    return this.messaging.enqueue({
      organizationId: conversation.organizationId,
      channelId: conversation.channelId,
      contactId: contact.id,
      conversationId: conversation.id,
      type: 'TEMPLATE',
      template: {
        name: response.template?.name ?? '',
        language: response.template?.language ?? '',
        components: response.template?.components as TemplateComponentInput[] | undefined,
      },
      idempotencyKey,
      senderType: ActorType.SYSTEM,
    });
  }
}
