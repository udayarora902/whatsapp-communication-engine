import { Injectable } from '@nestjs/common';
import { Message, MessageType } from '@prisma/client';
import { toWaId } from '../../common/utils/phone';
import { StorageService } from '../../infra/storage/storage.service';
import {
  OutboundMediaKind,
  OutboundPayload,
  OutboundTemplateComponent,
  RichContent,
} from '../channels/providers/provider.interface';
import { ProviderError } from '../channels/providers/provider.errors';

const MEDIA_KIND: Partial<Record<MessageType, OutboundMediaKind>> = {
  IMAGE: 'image',
  VIDEO: 'video',
  DOCUMENT: 'document',
  AUDIO: 'audio',
  STICKER: 'sticker',
};

interface StoredPayload {
  text?: string;
  template?: { name: string; language: string; components?: OutboundTemplateComponent[] };
  media?: { storageKey?: string; url?: string; caption?: string; filename?: string };
  interactive?: Record<string, unknown>;
  location?: { latitude: number; longitude: number; name?: string; address?: string };
  rich?: RichContent;
}

// Media links handed to the provider must be fetchable from the public internet, so stored objects
// are exposed through a short lived signed url rather than streamed through the API.
const MEDIA_URL_TTL_SECONDS = 6 * 3600;

@Injectable()
export class OutboundPayloadBuilder {
  constructor(private readonly storage: StorageService) {}

  async build(message: Message, contactPhoneE164: string): Promise<OutboundPayload> {
    const to = toWaId(contactPhoneE164);
    const payload = (message.payload ?? {}) as StoredPayload;
    // Rich messages are stored as INTERACTIVE, REACTION or CONTACTS; the structured content wins
    // over the raw interactive passthrough.
    if (payload.rich) {
      return { type: 'rich', to, content: payload.rich };
    }
    switch (message.type) {
      case MessageType.TEXT:
        return { type: 'text', to, text: message.body ?? payload.text ?? '' };
      case MessageType.TEMPLATE: {
        if (!payload.template) {
          throw this.invalid('Template message has no template payload');
        }
        return {
          type: 'template',
          to,
          name: payload.template.name,
          language: payload.template.language,
          components: payload.template.components,
        };
      }
      case MessageType.INTERACTIVE:
        if (!payload.interactive) {
          throw this.invalid('Interactive message has no interactive payload');
        }
        return { type: 'interactive', to, interactive: payload.interactive };
      case MessageType.LOCATION:
        if (!payload.location) {
          throw this.invalid('Location message has no coordinates');
        }
        return { type: 'location', to, ...payload.location };
      default: {
        const mediaType = MEDIA_KIND[message.type];
        if (!mediaType) {
          throw this.invalid(`Message type ${message.type} cannot be sent`);
        }
        const url = await this.resolveMediaUrl(message, payload);
        return {
          type: 'media',
          to,
          mediaType,
          url,
          caption: payload.media?.caption ?? message.body ?? undefined,
          filename: payload.media?.filename,
        };
      }
    }
  }

  private async resolveMediaUrl(message: Message, payload: StoredPayload): Promise<string> {
    const key = message.mediaKey ?? payload.media?.storageKey;
    if (key) {
      this.storage.assertTenantKey(message.organizationId, key);
      return this.storage.getSignedUrl(key, MEDIA_URL_TTL_SECONDS);
    }
    if (payload.media?.url) {
      return payload.media.url;
    }
    throw this.invalid('Media message has neither a storage key nor a url');
  }

  private invalid(message: string): ProviderError {
    return new ProviderError(message, { code: 'INVALID_PARAMETER', kind: 'TERMINAL' });
  }
}
