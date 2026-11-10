import { ActorType, Message, MessageType } from '@prisma/client';

export type OutboundMessageType = Extract<
  MessageType,
  | 'TEXT'
  | 'TEMPLATE'
  | 'IMAGE'
  | 'VIDEO'
  | 'DOCUMENT'
  | 'AUDIO'
  | 'INTERACTIVE'
  | 'STICKER'
  | 'LOCATION'
>;

export interface TemplateComponentInput {
  type: 'header' | 'body' | 'button';
  subType?: string;
  index?: number;
  parameters: Array<{
    type: 'text' | 'image' | 'video' | 'document' | 'payload' | 'currency' | 'date_time';
    value: string;
  }>;
}

export interface SendMessageInput {
  organizationId: string;
  channelId: string;
  contactId?: string;
  phoneE164?: string;
  conversationId?: string;
  type: OutboundMessageType;
  text?: string;
  template?: { name: string; language: string; components?: TemplateComponentInput[] };
  media?: {
    storageKey?: string;
    url?: string;
    caption?: string;
    filename?: string;
    mimeType?: string;
  };
  interactive?: Record<string, unknown>;
  location?: { latitude: number; longitude: number; name?: string; address?: string };
  idempotencyKey?: string;
  campaignId?: string;
  executionId?: string;
  senderUserId?: string;
  senderType?: ActorType;
  skipConsentCheck?: boolean;
}

export interface OutboundMessagePort {
  enqueue(input: SendMessageInput): Promise<Message>;
}

export interface ConversationCorrelationPort {
  findOrOpen(organizationId: string, channelId: string, contactId: string): Promise<{ id: string }>;
}

export const OUTBOUND_MESSAGE_PORT = Symbol('OUTBOUND_MESSAGE_PORT');
