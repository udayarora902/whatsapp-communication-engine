import { ValidationDomainError } from '../../common/errors/domain.errors';
import { OutboundMessageType, SendMessageInput } from './messaging.contracts';

export const CAPABILITY_FOR_TYPE: Record<OutboundMessageType, string> = {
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

export function assertContentForType(input: SendMessageInput): void {
  const missing =
    (input.type === 'TEXT' && !input.text?.trim()) ||
    (input.type === 'TEMPLATE' && !input.template) ||
    (CAPABILITY_FOR_TYPE[input.type] === 'media' &&
      !input.media?.storageKey &&
      !input.media?.url) ||
    (input.type === 'INTERACTIVE' && !input.interactive) ||
    (input.type === 'LOCATION' && !input.location);
  if (missing) {
    throw new ValidationDomainError(`Message of type ${input.type} is missing its content`);
  }
}

export function bodyFor(input: SendMessageInput): string | null {
  if (input.type === 'TEXT') {
    return input.text ?? null;
  }
  if (CAPABILITY_FOR_TYPE[input.type] === 'media') {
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
