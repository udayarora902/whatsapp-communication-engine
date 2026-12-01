import { EVENTS } from '../../common/events/event-names';
import { ActorType, Message, MessageType } from '@prisma/client';
import {
  ButtonsContent,
  CatalogContent,
  ContactCard,
  CtaUrlContent,
  FlowContent,
  ListContent,
  LocationRequestContent,
  ProductContent,
  ProductListContent,
  ReactionContent,
  TemplateActionParameter,
} from '../channels/providers/outbound-payload.types';

// Message types stored as is in Message.type.
export type StoredOutboundType = Extract<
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

// Rich API types. They are stored as INTERACTIVE, REACTION or CONTACTS with the structured content
// in Message.payload.rich; see RICH_STORED_TYPE in rich-content.ts.
export type RichOutboundType =
  | 'BUTTONS'
  | 'LIST'
  | 'CTA_URL'
  | 'PRODUCT'
  | 'PRODUCT_LIST'
  | 'CATALOG'
  | 'LOCATION_REQUEST'
  | 'FLOW'
  | 'REACTION'
  | 'CONTACTS';

export type OutboundMessageType = StoredOutboundType | RichOutboundType;

export type TemplateParameterType =
  | 'text'
  | 'image'
  | 'video'
  | 'document'
  | 'payload'
  | 'currency'
  | 'date_time'
  | 'coupon_code'
  | 'action'
  | 'limited_time_offer'
  | 'product';

export interface TemplateParameterInput {
  type: TemplateParameterType;
  value: string;
  // Flow buttons (flowToken, flowActionData), catalog and multi product buttons
  // (thumbnailProductRetailerId, sections).
  action?: TemplateActionParameter;
  product?: { catalogId: string; productRetailerId: string };
}

export interface TemplateComponentInput {
  type: 'header' | 'body' | 'button' | 'carousel' | 'limited_time_offer';
  subType?: string;
  index?: number;
  parameters: TemplateParameterInput[];
  // Carousel only: one entry per card with its own header, body and button components.
  cards?: Array<{ cardIndex: number; components: TemplateComponentInput[] }>;
}

export type ButtonsInput = Omit<ButtonsContent, 'kind'>;
export type ListInput = Omit<ListContent, 'kind'>;
export type CtaUrlInput = Omit<CtaUrlContent, 'kind'>;
// catalogId is the ProductCatalog row id; it is resolved to the Meta catalog id on enqueue.
export type ProductInput = Omit<ProductContent, 'kind'>;
export type ProductListInput = Omit<ProductListContent, 'kind'>;
export type CatalogInput = Omit<CatalogContent, 'kind'>;
export type LocationRequestInput = Omit<LocationRequestContent, 'kind'>;
// messageId is the id of a Message row in the same conversation.
export type ReactionInput = Omit<ReactionContent, 'kind'>;
export type ContactCardInput = ContactCard;
// flowId is the WhatsAppFlow row id. flowToken defaults to flow:{flowId}:{random}.
export type FlowInput = Omit<FlowContent, 'kind' | 'flowToken' | 'mode' | 'flowAction'> & {
  flowToken?: string;
  flowAction?: FlowContent['flowAction'];
};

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
  // Raw WhatsApp interactive object, sent unchanged. Prefer the structured rich fields below.
  interactive?: Record<string, unknown>;
  location?: { latitude: number; longitude: number; name?: string; address?: string };
  buttons?: ButtonsInput;
  list?: ListInput;
  ctaUrl?: CtaUrlInput;
  product?: ProductInput;
  productList?: ProductListInput;
  catalog?: CatalogInput;
  locationRequest?: LocationRequestInput;
  reaction?: ReactionInput;
  contacts?: ContactCardInput[];
  flow?: FlowInput;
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

// Inbound interactive replies whose id starts with this prefix are survey answers. They attach to
// the latest conversation without reopening it; see ConversationsCoreService.resolveForInbound.
export const CSAT_REPLY_PREFIX = 'csat:';

// Domain events owned by messaging that are not in the shared catalog.
export const MESSAGING_EVENTS = {
  AD_REFERRAL: EVENTS.CONVERSATION_AD_REFERRAL,
  AD_CONVERSION: EVENTS.AD_CONVERSION,
} as const;
