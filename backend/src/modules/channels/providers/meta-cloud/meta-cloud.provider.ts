import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ChannelStatus, ProviderKind } from '@prisma/client';
import { ProviderError } from '../provider.errors';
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
import { META_CAPABILITIES, verifyMetaSignature } from './meta-signature';
import { metaToken, requireExternalId, requireWabaId } from './meta-context';
import { MetaGraphClient } from './meta-graph.client';
import { buildMetaMessageBody } from './meta-payload.builder';
import {
  mapMetaCategory,
  mapMetaTemplate,
  mapMetaTemplateStatus,
  TemplateRecord,
} from './meta-template.mapper';
import { parseMetaWebhook } from './meta-webhook.parser';

export { META_ACCESS_TOKEN_KIND } from './meta-context';

interface PhoneNumberRecord {
  id?: string;
  display_phone_number?: string;
  verified_name?: string;
  quality_rating?: string;
  messaging_limit_tier?: string;
  code_verification_status?: string;
  status?: string;
  name_status?: string;
}

@Injectable()
export class MetaCloudProvider implements MessagingProvider {
  readonly kind = ProviderKind.META_CLOUD;
  private readonly appSecret?: string;

  constructor(
    private readonly graph: MetaGraphClient,
    config: ConfigService,
  ) {
    this.appSecret = config.get<string>('meta.appSecret');
  }

  getCapabilities(): ProviderCapabilities {
    return { ...META_CAPABILITIES };
  }

  async connectAccount(
    ctx: ProviderContext,
    input: ConnectAccountInput,
  ): Promise<ConnectAccountResult> {
    const phone = await this.graph.call<PhoneNumberRecord>(input.externalId, metaToken(ctx), {
      query: {
        fields: 'id,display_phone_number,verified_name,quality_rating,messaging_limit_tier',
      },
    });
    return {
      externalId: input.externalId,
      wabaId: input.wabaId,
      displayPhoneNumber: phone.display_phone_number ?? input.displayPhoneNumber,
      verifiedName: phone.verified_name,
      details: { qualityRating: phone.quality_rating, messagingTier: phone.messaging_limit_tier },
    };
  }

  async disconnectAccount(ctx: ProviderContext): Promise<void> {
    if (!ctx.wabaId) {
      return;
    }
    try {
      await this.graph.call(`${ctx.wabaId}/subscribed_apps`, metaToken(ctx), {
        method: 'DELETE',
        retries: 0,
      });
    } catch (error) {
      // A failed unsubscribe must not block disconnecting locally; the token is dropped anyway.
      if (!(error instanceof ProviderError)) {
        throw error;
      }
    }
  }

  async getAccountStatus(ctx: ProviderContext): Promise<AccountStatus> {
    const phone = await this.graph.call<PhoneNumberRecord>(requireExternalId(ctx), metaToken(ctx), {
      query: {
        fields:
          'id,display_phone_number,verified_name,quality_rating,messaging_limit_tier,status,name_status',
      },
    });
    const quality = phone.quality_rating?.toUpperCase();
    const status =
      quality === 'RED' || phone.status === 'RESTRICTED' || phone.status === 'FLAGGED'
        ? ChannelStatus.RESTRICTED
        : ChannelStatus.CONNECTED;
    return {
      status,
      qualityRating: phone.quality_rating,
      messagingTier: phone.messaging_limit_tier,
      verifiedName: phone.verified_name,
      displayPhoneNumber: phone.display_phone_number,
      details: { phoneStatus: phone.status, nameStatus: phone.name_status },
    };
  }

  async listPhoneNumbers(ctx: ProviderContext): Promise<ProviderPhoneNumber[]> {
    const wabaId = requireWabaId(ctx);
    const response = await this.graph.call<{ data?: PhoneNumberRecord[] }>(
      `${wabaId}/phone_numbers`,
      metaToken(ctx),
      {
        query: {
          fields:
            'id,display_phone_number,verified_name,quality_rating,messaging_limit_tier,status',
        },
      },
    );
    return (response.data ?? [])
      .filter((p) => p.id && p.display_phone_number)
      .map((p) => ({
        phoneNumberId: String(p.id),
        displayPhoneNumber: String(p.display_phone_number),
        verifiedName: p.verified_name,
        qualityRating: p.quality_rating,
        messagingLimitTier: p.messaging_limit_tier,
        status: p.status,
      }));
  }

  async subscribeWebhooks(ctx: ProviderContext): Promise<boolean> {
    const wabaId = requireWabaId(ctx);
    const response = await this.graph.call<{ success?: boolean }>(
      `${wabaId}/subscribed_apps`,
      metaToken(ctx),
      {
        method: 'POST',
        retries: 0,
      },
    );
    return response.success === true;
  }

  async sendMessage(ctx: ProviderContext, payload: OutboundPayload): Promise<SendResult> {
    const body = buildMetaMessageBody(payload);
    const response = await this.graph.call<{ messages?: Array<{ id?: string }> }>(
      `${requireExternalId(ctx)}/messages`,
      metaToken(ctx),
      { method: 'POST', body, retries: 0 },
    );
    const id = response.messages?.[0]?.id;
    if (!id) {
      throw new ProviderError('Meta accepted the request without returning a message id', {
        code: 'PROVIDER_UNKNOWN',
        kind: 'RETRYABLE',
      });
    }
    return { providerMessageId: id, raw: response };
  }

  async getTemplates(ctx: ProviderContext): Promise<ProviderTemplate[]> {
    const wabaId = requireWabaId(ctx);
    const out: ProviderTemplate[] = [];
    let after: string | undefined;
    for (let page = 0; page < 20; page += 1) {
      const response = await this.graph.call<{
        data?: TemplateRecord[];
        paging?: { cursors?: { after?: string }; next?: string };
      }>(`${wabaId}/message_templates`, metaToken(ctx), {
        query: {
          limit: '100',
          after,
          fields: 'id,name,language,category,status,components,rejected_reason,quality_score',
        },
      });
      for (const t of response.data ?? []) {
        const mapped = mapMetaTemplate(t);
        if (mapped) {
          out.push(mapped);
        }
      }
      if (!response.paging?.next || !response.paging.cursors?.after) {
        break;
      }
      after = response.paging.cursors.after;
    }
    return out;
  }

  async createTemplate(
    ctx: ProviderContext,
    input: CreateTemplateInput,
  ): Promise<ProviderTemplate> {
    const wabaId = requireWabaId(ctx);
    const response = await this.graph.call<{ id?: string; status?: string; category?: string }>(
      `${wabaId}/message_templates`,
      metaToken(ctx),
      {
        method: 'POST',
        retries: 0,
        body: {
          name: input.name,
          language: input.language,
          category: input.category,
          components: input.components,
        },
      },
    );
    return {
      externalId: response.id,
      name: input.name,
      language: input.language,
      category: mapMetaCategory(response.category) ?? input.category,
      status: mapMetaTemplateStatus(response.status),
      components: input.components,
    };
  }

  async deleteTemplate(ctx: ProviderContext, name: string): Promise<void> {
    const wabaId = requireWabaId(ctx);
    await this.graph.call(`${wabaId}/message_templates`, metaToken(ctx), {
      method: 'DELETE',
      retries: 0,
      query: { name },
    });
  }

  parseWebhook(body: unknown): ParsedWebhook {
    return parseMetaWebhook(body);
  }

  verifyWebhookSignature(rawBody: Buffer, signatureHeader: string | undefined): boolean {
    return verifyMetaSignature(this.appSecret, rawBody, signatureHeader);
  }

  async downloadMedia(
    ctx: ProviderContext,
    providerMediaId: string,
    options: DownloadMediaOptions = {},
  ): Promise<DownloadedMedia> {
    const meta = await this.graph.call<{ url?: string; mime_type?: string; file_size?: number }>(
      providerMediaId,
      metaToken(ctx),
    );
    if (!meta.url) {
      throw new ProviderError('Media url missing from Graph API response', {
        code: 'MEDIA_DOWNLOAD_FAILED',
        kind: 'TERMINAL',
      });
    }
    if (options.maxBytes && meta.file_size && meta.file_size > options.maxBytes) {
      throw new ProviderError('Media exceeds the size limit', {
        code: 'MEDIA_TOO_LARGE',
        kind: 'TERMINAL',
        details: { size: meta.file_size, maxBytes: options.maxBytes },
      });
    }
    const downloaded = await this.graph.downloadBinary(meta.url, metaToken(ctx), options.maxBytes);
    return { buffer: downloaded.buffer, mimeType: meta.mime_type ?? downloaded.mimeType };
  }
}
