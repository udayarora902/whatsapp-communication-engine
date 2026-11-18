import {
  ChannelStatus,
  MessageStatus,
  MessageType,
  ProviderKind,
  TemplateCategory,
  TemplateStatus,
} from '@prisma/client';
import { OutboundPayload } from './outbound-payload.types';

export * from './outbound-payload.types';

// Decrypted context handed to a provider for one call. Credentials never leave the worker or
// API process and are never persisted in this shape.
export interface ProviderContext {
  channelId: string;
  organizationId: string;
  externalId: string | null;
  wabaId?: string | null;
  settings: Record<string, unknown>;
  credentials: Record<string, string>;
}

export interface ProviderCapabilities {
  text: boolean;
  template: boolean;
  media: boolean;
  interactive: boolean;
  location: boolean;
  reactions: boolean;
  templateManagement: boolean;
  webhooks: boolean;
  maxMediaBytes: number;
  // Added after the first channels were created. Stored capability rows may lack them, so
  // channel-guards falls back to per provider defaults when a key is missing.
  contacts?: boolean;
  commerce?: boolean;
  flows?: boolean;
  // True for adapters that drive WhatsApp outside the official Business Platform. API responses
  // surface it so clients can warn tenants about the ban and compliance risk.
  unofficial?: boolean;
}

export interface SendResult {
  providerMessageId: string;
  raw: unknown;
}

export interface AccountStatus {
  status: ChannelStatus;
  qualityRating?: string;
  messagingTier?: string;
  verifiedName?: string;
  displayPhoneNumber?: string;
  details: Record<string, unknown>;
}

export interface ConnectAccountInput {
  externalId: string;
  wabaId?: string;
  displayPhoneNumber?: string;
}

export interface ConnectAccountResult {
  externalId: string;
  wabaId?: string;
  displayPhoneNumber?: string;
  verifiedName?: string;
  details: Record<string, unknown>;
}

export interface ProviderPhoneNumber {
  phoneNumberId: string;
  displayPhoneNumber: string;
  verifiedName?: string;
  qualityRating?: string;
  messagingLimitTier?: string;
  status?: string;
}

export interface ProviderTemplate {
  externalId?: string;
  name: string;
  language: string;
  category: TemplateCategory;
  status: TemplateStatus;
  components: unknown[];
  rejectionReason?: string;
  qualityScore?: string;
}

export interface CreateTemplateInput {
  name: string;
  language: string;
  category: TemplateCategory;
  components: unknown[];
}

export interface NormalizedInboundMessage {
  providerMessageId: string;
  from: string;
  profileName?: string;
  timestamp: Date;
  type: MessageType;
  text?: string;
  media?: {
    providerMediaId: string;
    mimeType?: string;
    sha256?: string;
    caption?: string;
    filename?: string;
  };
  location?: { latitude: number; longitude: number; name?: string; address?: string };
  interactive?: Record<string, unknown>;
  contextProviderMessageId?: string;
  // Click to WhatsApp ad or post that started this message, when present.
  referral?: InboundReferral;
  // Completed WhatsApp Flow (interactive nfm_reply) with its parsed response_json.
  flowReply?: InboundFlowReply;
  raw: unknown;
}

export interface InboundReferral {
  sourceUrl?: string;
  sourceId?: string;
  sourceType?: string;
  headline?: string;
  body?: string;
  mediaType?: string;
  imageUrl?: string;
  videoUrl?: string;
  thumbnailUrl?: string;
  ctwaClid?: string;
}

export interface InboundFlowReply {
  name?: string;
  body?: string;
  flowToken?: string;
  response: Record<string, unknown>;
}

export interface NormalizedStatusUpdate {
  providerMessageId: string;
  status: MessageStatus;
  timestamp: Date;
  recipient?: string;
  errorCode?: string;
  errorMessage?: string;
  raw: unknown;
}

export interface NormalizedTemplateStatusUpdate {
  externalId?: string;
  name?: string;
  language?: string;
  status: TemplateStatus;
  reason?: string;
  raw: unknown;
}

export interface NormalizedAccountUpdate {
  kind:
    | 'account_quality'
    | 'phone_quality'
    | 'account_review'
    | 'account_update'
    | 'connection'
    | 'unknown';
  phoneNumberId?: string;
  displayPhoneNumber?: string;
  qualityRating?: string;
  messagingTier?: string;
  status?: string;
  raw: unknown;
}

export interface ParsedWebhookEntry {
  wabaId?: string;
  phoneNumberId?: string;
  displayPhoneNumber?: string;
  messages: NormalizedInboundMessage[];
  statuses: NormalizedStatusUpdate[];
  templateUpdates: NormalizedTemplateStatusUpdate[];
  accountUpdates: NormalizedAccountUpdate[];
}

export interface ParsedWebhook {
  entries: ParsedWebhookEntry[];
}

export interface DownloadMediaOptions {
  // Downloads larger than this are aborted with a terminal MEDIA_TOO_LARGE error.
  maxBytes?: number;
}

export interface DownloadedMedia {
  buffer: Buffer;
  mimeType: string;
  filename?: string;
}

export interface MessagingProvider {
  readonly kind: ProviderKind;
  getCapabilities(): ProviderCapabilities;
  connectAccount(ctx: ProviderContext, input: ConnectAccountInput): Promise<ConnectAccountResult>;
  disconnectAccount(ctx: ProviderContext): Promise<void>;
  getAccountStatus(ctx: ProviderContext): Promise<AccountStatus>;
  listPhoneNumbers(ctx: ProviderContext): Promise<ProviderPhoneNumber[]>;
  subscribeWebhooks(ctx: ProviderContext): Promise<boolean>;
  sendMessage(ctx: ProviderContext, payload: OutboundPayload): Promise<SendResult>;
  getTemplates(ctx: ProviderContext): Promise<ProviderTemplate[]>;
  createTemplate(ctx: ProviderContext, input: CreateTemplateInput): Promise<ProviderTemplate>;
  deleteTemplate(ctx: ProviderContext, name: string): Promise<void>;
  parseWebhook(body: unknown): ParsedWebhook;
  verifyWebhookSignature(rawBody: Buffer, signatureHeader: string | undefined): boolean;
  downloadMedia(
    ctx: ProviderContext,
    providerMediaId: string,
    options?: DownloadMediaOptions,
  ): Promise<DownloadedMedia>;
}
