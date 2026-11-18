import { ValidationDomainError } from '../../common/errors/domain.errors';
import { OutboundMessageType, SendMessageInput, StoredOutboundType } from './messaging.contracts';
import { isRichType, RICH_TYPES, richContentFromInput } from './rich-content';

export const CAPABILITY_FOR_TYPE: Record<StoredOutboundType, string> = {
  TEXT: 'text',
  TEMPLATE: 'template',
  IMAGE: 'media',
  VIDEO: 'media',
  DOCUMENT: 'media',
  AUDIO: 'media',
  STICKER: 'media',
  INTERACTIVE: 'interactive',
  LOCATION: 'location',
};

export function capabilityFor(type: OutboundMessageType): string {
  return isRichType(type) ? RICH_TYPES[type].capability : CAPABILITY_FOR_TYPE[type];
}

export function assertContentForType(input: SendMessageInput): void {
  const media = !isRichType(input.type) && CAPABILITY_FOR_TYPE[input.type] === 'media';
  const missing =
    (input.type === 'TEXT' && !input.text?.trim()) ||
    (input.type === 'TEMPLATE' && !input.template) ||
    (media && !input.media?.storageKey && !input.media?.url) ||
    (input.type === 'INTERACTIVE' && !input.interactive) ||
    (input.type === 'LOCATION' && !input.location) ||
    (isRichType(input.type) && !richContentFromInput(input));
  if (missing) {
    throw new ValidationDomainError(`Message of type ${input.type} is missing its content`);
  }
  // WhatsApp renders stickers without captions and rejects captioned sticker requests.
  if (input.type === 'STICKER' && input.media?.caption) {
    throw new ValidationDomainError('Sticker messages cannot carry a caption');
  }
}

export function bodyFor(input: SendMessageInput): string | null {
  if (input.type === 'TEXT') {
    return input.text ?? null;
  }
  if (!isRichType(input.type) && CAPABILITY_FOR_TYPE[input.type] === 'media') {
    return input.media?.caption ?? null;
  }
  if (input.type === 'LOCATION') {
    return input.location?.name ?? input.location?.address ?? null;
  }
  return null;
}

export function payloadFor(input: SendMessageInput): Record<string, unknown> {
  return {
    text: input.text,
    template: input.template,
    media: input.media,
    interactive: input.interactive,
    location: input.location,
  };
}
