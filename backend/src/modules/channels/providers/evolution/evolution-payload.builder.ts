import { ProviderError } from '../provider.errors';
import { OutboundPayload } from '../provider.interface';

export interface EvolutionSendRequest {
  path: string;
  body: Record<string, unknown>;
}

// Maps a provider neutral payload onto the Evolution v2 message endpoints. Templates, interactive
// and rich messages (buttons, lists, products, flows, reactions, contacts) have no supported
// unofficial equivalent and fail terminally with the same code the enqueue capability check uses.
export function buildEvolutionSend(payload: OutboundPayload): EvolutionSendRequest {
  switch (payload.type) {
    case 'text':
      return {
        path: 'message/sendText',
        body: { number: payload.to, text: payload.text, linkPreview: payload.previewUrl ?? false },
      };
    case 'media':
      if (payload.mediaType === 'audio') {
        return {
          path: 'message/sendWhatsAppAudio',
          body: { number: payload.to, audio: payload.url },
        };
      }
      if (payload.mediaType === 'sticker') {
        return { path: 'message/sendSticker', body: { number: payload.to, sticker: payload.url } };
      }
      return {
        path: 'message/sendMedia',
        body: {
          number: payload.to,
          mediatype: payload.mediaType,
          media: payload.url,
          caption: payload.caption,
          fileName: payload.filename,
        },
      };
    case 'location':
      return {
        path: 'message/sendLocation',
        body: {
          number: payload.to,
          latitude: payload.latitude,
          longitude: payload.longitude,
          name: payload.name ?? '',
          address: payload.address ?? '',
        },
      };
    default: {
      const label = payload.type === 'rich' ? payload.content.kind : payload.type;
      throw new ProviderError(`Evolution channels cannot send ${label} messages`, {
        code: 'CAPABILITY_NOT_SUPPORTED',
        kind: 'TERMINAL',
      });
    }
  }
}
