import { Injectable } from '@nestjs/common';
import { ChannelStatus, ProviderKind } from '@prisma/client';
import { timingSafeEqual } from 'node:crypto';
import { ProviderError } from '../provider.errors';
import {
  AccountStatus,
  ConnectAccountInput,
  ConnectAccountResult,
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
import { EvolutionClient } from './evolution.client';
import { buildEvolutionSend } from './evolution-payload.builder';
import { parseEvolutionWebhook, phoneFromJid } from './evolution-webhook.parser';

export const EVOLUTION_INSTANCE_TOKEN_KIND = 'instance_token';
export const EVOLUTION_WEBHOOK_SECRET_KIND = 'webhook_secret';
export const EVOLUTION_EVENTS = ['MESSAGES_UPSERT', 'MESSAGES_UPDATE', 'CONNECTION_UPDATE'];

export const EVOLUTION_CAPABILITIES: ProviderCapabilities = {
  text: true,
  template: false,
  media: true,
  interactive: false,
  location: true,
  reactions: false,
  templateManagement: false,
  webhooks: true,
  maxMediaBytes: 16 * 1024 * 1024,
  contacts: false,
  commerce: false,
  flows: false,
  unofficial: true,
};

export interface EvolutionQrCode {
  base64: string | null;
  pairingCode: string | null;
  code: string | null;
}

const STATE_MAP: Record<string, ChannelStatus> = {
  open: ChannelStatus.CONNECTED,
  connecting: ChannelStatus.PENDING,
  close: ChannelStatus.DISCONNECTED,
};

// Unofficial WhatsApp Web gateway. See README.md in this folder for the risk assessment. The
// adapter is self contained so removing it is a folder delete plus the registry entry.
@Injectable()
export class EvolutionProvider implements MessagingProvider {
  readonly kind = ProviderKind.EVOLUTION;

  constructor(private readonly client: EvolutionClient) {}

  getCapabilities(): ProviderCapabilities {
    return { ...EVOLUTION_CAPABILITIES };
  }

  // Creates the Evolution instance and returns the first QR code in details.qrCode.
  async connectAccount(
    ctx: ProviderContext,
    input: ConnectAccountInput,
  ): Promise<ConnectAccountResult> {
    const response = await this.client.request<{
      instance?: { instanceId?: string; status?: string };
      qrcode?: { base64?: string; pairingCode?: string; code?: string };
    }>('instance/create', {
      method: 'POST',
      retries: 0,
      body: {
        instanceName: input.externalId,
        token: this.instanceToken(ctx),
        qrcode: true,
        integration: 'WHATSAPP-BAILEYS',
        webhook: this.webhookConfig(ctx),
      },
    });
    return {
      externalId: input.externalId,
      details: {
        instanceId: response.instance?.instanceId,
        state: response.instance?.status ?? 'connecting',
        qrCode: response.qrcode?.base64 ?? null,
        pairingCode: response.qrcode?.pairingCode ?? null,
      },
    };
  }

  async getQrCode(ctx: ProviderContext): Promise<EvolutionQrCode> {
    const response = await this.client.request<{
      base64?: string;
      pairingCode?: string;
      code?: string;
    }>(`instance/connect/${this.instance(ctx)}`, { apiKey: this.instanceToken(ctx) });
    return {
      base64: response.base64 ?? null,
      pairingCode: response.pairingCode ?? null,
      code: response.code ?? null,
    };
  }

  async disconnectAccount(ctx: ProviderContext): Promise<void> {
    const name = this.instance(ctx);
    await this.client.request(`instance/logout/${name}`, { method: 'DELETE', retries: 0 });
    try {
      await this.client.request(`instance/delete/${name}`, { method: 'DELETE', retries: 0 });
    } catch (error) {
      // A logged out instance that cannot be deleted only wastes gateway resources.
      if (!(error instanceof ProviderError)) {
        throw error;
      }
    }
  }

  async getAccountStatus(ctx: ProviderContext): Promise<AccountStatus> {
    const response = await this.client.request<{ instance?: { state?: string } }>(
      `instance/connectionState/${this.instance(ctx)}`,
      { apiKey: this.instanceToken(ctx) },
    );
    const state = response.instance?.state ?? 'close';
    return {
      status: STATE_MAP[state] ?? ChannelStatus.ERROR,
      details: { state, unofficial: true },
    };
  }

  async listPhoneNumbers(ctx: ProviderContext): Promise<ProviderPhoneNumber[]> {
    const name = this.instance(ctx);
    const response = await this.client.request<
      Array<{ name?: string; ownerJid?: string; profileName?: string; connectionStatus?: string }>
    >(`instance/fetchInstances?instanceName=${encodeURIComponent(name)}`);
    return (Array.isArray(response) ? response : [])
      .map((i) => ({ phone: phoneFromJid(i.ownerJid), item: i }))
      .filter((x): x is { phone: string; item: (typeof response)[number] } => Boolean(x.phone))
      .map(({ phone, item }) => ({
        phoneNumberId: name,
        displayPhoneNumber: `+${phone}`,
        verifiedName: item.profileName,
        status: item.connectionStatus,
      }));
  }

  async subscribeWebhooks(ctx: ProviderContext): Promise<boolean> {
    await this.client.request(`webhook/set/${this.instance(ctx)}`, {
      method: 'POST',
      retries: 0,
      body: { webhook: { enabled: true, ...this.webhookConfig(ctx) } },
    });
    return true;
  }

  async sendMessage(ctx: ProviderContext, payload: OutboundPayload): Promise<SendResult> {
    const { path, body } = buildEvolutionSend(payload);
    const response = await this.client.request<{ key?: { id?: string } }>(
      `${path}/${this.instance(ctx)}`,
      { method: 'POST', body, retries: 0, apiKey: this.instanceToken(ctx) },
    );
    const id = response.key?.id;
    if (!id) {
      throw new ProviderError('Evolution accepted the request without a message id', {
        code: 'PROVIDER_UNKNOWN',
        kind: 'RETRYABLE',
      });
    }
    return { providerMessageId: id, raw: { key: response.key } };
  }

  async getTemplates(): Promise<ProviderTemplate[]> {
    return [];
  }

  createTemplate(): Promise<ProviderTemplate> {
    return Promise.reject(templatesUnsupported());
  }

  deleteTemplate(): Promise<void> {
    return Promise.reject(templatesUnsupported());
  }

  parseWebhook(body: unknown): ParsedWebhook {
    return parseEvolutionWebhook(body);
  }

  // Global check against the platform api key. Per channel webhooks are verified with
  // verifyApiKey against the channel webhook secret instead.
  verifyWebhookSignature(_rawBody: Buffer, apiKeyHeader: string | undefined): boolean {
    return verifyApiKey(this.client.globalApiKey(), apiKeyHeader);
  }

  async downloadMedia(
    ctx: ProviderContext,
    providerMediaId: string,
    options: DownloadMediaOptions = {},
  ): Promise<DownloadedMedia> {
    const response = await this.client.request<{
      base64?: string;
      mimetype?: string;
      fileName?: string;
    }>(`chat/getBase64FromMediaMessage/${this.instance(ctx)}`, {
      method: 'POST',
      apiKey: this.instanceToken(ctx),
      body: { message: { key: { id: providerMediaId } }, convertToMp4: false },
    });
    const encoded = response.base64 ?? '';
    // Base64 inflates by four thirds, so the decoded size is known before allocating the buffer.
    const size = Math.floor((encoded.length * 3) / 4);
    if (options.maxBytes && size > options.maxBytes) {
      throw new ProviderError('Media exceeds the size limit', {
        code: 'MEDIA_TOO_LARGE',
        kind: 'TERMINAL',
        details: { size, maxBytes: options.maxBytes },
      });
    }
    const buffer = Buffer.from(encoded, 'base64');
    if (buffer.length === 0) {
      throw new ProviderError('Evolution returned an empty media body', {
        code: 'MEDIA_DOWNLOAD_FAILED',
        kind: 'TERMINAL',
      });
    }
    return {
      buffer,
      mimeType: (response.mimetype ?? 'application/octet-stream').split(';')[0],
      filename: response.fileName,
    };
  }

  private webhookConfig(ctx: ProviderContext): Record<string, unknown> {
    return {
      url: this.client.webhookUrl(ctx.channelId),
      byEvents: false,
      base64: false,
      headers: { apikey: ctx.credentials[EVOLUTION_WEBHOOK_SECRET_KIND] },
      events: EVOLUTION_EVENTS,
    };
  }

  private instance(ctx: ProviderContext): string {
    if (!ctx.externalId) {
      throw new ProviderError('Channel has no Evolution instance name', {
        code: 'INVALID_PARAMETER',
        kind: 'TERMINAL',
      });
    }
    return ctx.externalId;
  }

  private instanceToken(ctx: ProviderContext): string | undefined {
    return ctx.credentials[EVOLUTION_INSTANCE_TOKEN_KIND];
  }
}

export function verifyApiKey(expected: string | undefined, provided: string | undefined): boolean {
  if (!expected || !provided) {
    return false;
  }
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

function templatesUnsupported(): ProviderError {
  return new ProviderError('Evolution channels do not support message templates', {
    code: 'TEMPLATES_UNSUPPORTED',
    kind: 'TERMINAL',
  });
}
