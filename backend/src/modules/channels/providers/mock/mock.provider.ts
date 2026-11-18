import { Injectable } from '@nestjs/common';
import { ChannelStatus, ProviderKind, TemplateStatus } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { classifyMetaError, ProviderError } from '../provider.errors';
import {
  AccountStatus,
  ConnectAccountInput,
  ConnectAccountResult,
  CreateTemplateInput,
  DownloadedMedia,
  DownloadMediaOptions,
  MessagingProvider,
  OutboundPayload,
  ParsedWebhook,
  ProviderCapabilities,
  ProviderContext,
  ProviderPhoneNumber,
  ProviderTemplate,
  SendResult,
} from '../provider.interface';
import { parseMetaWebhook } from '../meta-cloud/meta-webhook.parser';
import {
  buildMockInboundPayload,
  buildMockStatusPayload,
  MockInboundInput,
  MockStatusInput,
} from './mock-webhook.builder';

export type { MockInboundInput, MockStatusInput } from './mock-webhook.builder';

export interface MockSentRecord {
  channelId: string;
  organizationId: string;
  providerMessageId: string;
  payload: OutboundPayload;
  sentAt: Date;
}

// Text prefix that makes the mock fail a send with a given Meta error code, for example
// "__fail__:131047 hello" raises a terminal re-engagement error.
const FAIL_PREFIX = '__fail__:';

// In memory provider used by tests and local development. It speaks the same normalized shapes as
// the Meta provider and emits Meta formatted webhook payloads so the inbound pipeline is exercised
// end to end without network access.
@Injectable()
export class MockProvider implements MessagingProvider {
  readonly kind = ProviderKind.MOCK;
  readonly sent: MockSentRecord[] = [];
  readonly templates = new Map<string, ProviderTemplate[]>();
  readonly media = new Map<string, DownloadedMedia>();

  getCapabilities(): ProviderCapabilities {
    return {
      text: true,
      template: true,
      media: true,
      interactive: true,
      location: true,
      reactions: true,
      templateManagement: true,
      webhooks: true,
      maxMediaBytes: 16 * 1024 * 1024,
      contacts: true,
      commerce: true,
      flows: true,
    };
  }

  reset(): void {
    this.sent.length = 0;
    this.templates.clear();
    this.media.clear();
  }

  async connectAccount(
    _ctx: ProviderContext,
    input: ConnectAccountInput,
  ): Promise<ConnectAccountResult> {
    return {
      externalId: input.externalId,
      wabaId: input.wabaId ?? `mock-waba-${input.externalId}`,
      displayPhoneNumber: input.displayPhoneNumber ?? '+10000000000',
      verifiedName: 'Mock Business',
      details: { mock: true },
    };
  }

  async disconnectAccount(): Promise<void> {
    return;
  }

  async getAccountStatus(ctx: ProviderContext): Promise<AccountStatus> {
    const forced = ctx.settings.mockStatus;
    const status =
      typeof forced === 'string' && forced in ChannelStatus
        ? (forced as ChannelStatus)
        : ChannelStatus.CONNECTED;
    return { status, qualityRating: 'GREEN', messagingTier: 'TIER_1K', details: { mock: true } };
  }

  async listPhoneNumbers(ctx: ProviderContext): Promise<ProviderPhoneNumber[]> {
    return [
      {
        phoneNumberId: ctx.externalId ?? 'mock-phone',
        displayPhoneNumber: String(ctx.settings.displayPhoneNumber ?? '+10000000000'),
        verifiedName: 'Mock Business',
        qualityRating: 'GREEN',
        messagingLimitTier: 'TIER_1K',
        status: 'CONNECTED',
      },
    ];
  }

  async subscribeWebhooks(): Promise<boolean> {
    return true;
  }

  async sendMessage(ctx: ProviderContext, payload: OutboundPayload): Promise<SendResult> {
    const text =
      payload.type === 'text'
        ? payload.text
        : payload.type === 'media'
          ? payload.caption
          : payload.type === 'rich' && 'body' in payload.content
            ? payload.content.body
            : undefined;
    if (text?.startsWith(FAIL_PREFIX)) {
      const code = Number(text.slice(FAIL_PREFIX.length).split(/\s/)[0]);
      const mapping = classifyMetaError(code, 400);
      throw new ProviderError(`Mock failure with Meta code ${code}`, {
        code: mapping.code,
        kind: mapping.kind,
        providerCode: code,
        httpStatus: 400,
      });
    }
    const providerMessageId = `wamid.mock.${randomUUID()}`;
    this.sent.push({
      channelId: ctx.channelId,
      organizationId: ctx.organizationId,
      providerMessageId,
      payload,
      sentAt: new Date(),
    });
    return { providerMessageId, raw: { messages: [{ id: providerMessageId }], mock: true } };
  }

  async getTemplates(ctx: ProviderContext): Promise<ProviderTemplate[]> {
    return [...(this.templates.get(ctx.channelId) ?? [])];
  }

  async createTemplate(
    ctx: ProviderContext,
    input: CreateTemplateInput,
  ): Promise<ProviderTemplate> {
    const template: ProviderTemplate = {
      externalId: `mock-tpl-${randomUUID()}`,
      name: input.name,
      language: input.language,
      category: input.category,
      status: TemplateStatus.APPROVED,
      components: input.components,
    };
    const list = this.templates.get(ctx.channelId) ?? [];
    list.push(template);
    this.templates.set(ctx.channelId, list);
    return template;
  }

  async deleteTemplate(ctx: ProviderContext, name: string): Promise<void> {
    const list = this.templates.get(ctx.channelId) ?? [];
    this.templates.set(
      ctx.channelId,
      list.filter((t) => t.name !== name),
    );
  }

  parseWebhook(body: unknown): ParsedWebhook {
    return parseMetaWebhook(body);
  }

  verifyWebhookSignature(): boolean {
    return true;
  }

  async downloadMedia(
    _ctx: ProviderContext,
    providerMediaId: string,
    options: DownloadMediaOptions = {},
  ): Promise<DownloadedMedia> {
    const media = this.media.get(providerMediaId) ?? {
      buffer: Buffer.from(`mock media ${providerMediaId}`),
      mimeType: 'text/plain',
      filename: `${providerMediaId}.txt`,
    };
    if (options.maxBytes && media.buffer.length > options.maxBytes) {
      throw new ProviderError('Media exceeds the size limit', {
        code: 'MEDIA_TOO_LARGE',
        kind: 'TERMINAL',
      });
    }
    return media;
  }

  buildInboundPayload(input: MockInboundInput): Record<string, unknown> {
    return buildMockInboundPayload(input);
  }

  buildStatusPayload(input: MockStatusInput): Record<string, unknown> {
    return buildMockStatusPayload(input);
  }
}
