import { MessageType } from '@prisma/client';
import { RichContent, RichContentKind } from '../channels/providers/outbound-payload.types';
import { OutboundMessageType, RichOutboundType, SendMessageInput } from './messaging.contracts';

interface RichTypeSpec {
  kind: RichContentKind;
  stored: MessageType;
  capability: string;
}

export const RICH_TYPES: Record<RichOutboundType, RichTypeSpec> = {
  BUTTONS: { kind: 'buttons', stored: MessageType.INTERACTIVE, capability: 'interactive' },
  LIST: { kind: 'list', stored: MessageType.INTERACTIVE, capability: 'interactive' },
  CTA_URL: { kind: 'cta_url', stored: MessageType.INTERACTIVE, capability: 'interactive' },
  PRODUCT: { kind: 'product', stored: MessageType.INTERACTIVE, capability: 'commerce' },
  PRODUCT_LIST: { kind: 'product_list', stored: MessageType.INTERACTIVE, capability: 'commerce' },
  CATALOG: { kind: 'catalog', stored: MessageType.INTERACTIVE, capability: 'commerce' },
  LOCATION_REQUEST: {
    kind: 'location_request',
    stored: MessageType.INTERACTIVE,
    capability: 'interactive',
  },
  FLOW: { kind: 'flow', stored: MessageType.INTERACTIVE, capability: 'flows' },
  REACTION: { kind: 'reaction', stored: MessageType.REACTION, capability: 'reactions' },
  CONTACTS: { kind: 'contacts', stored: MessageType.CONTACTS, capability: 'contacts' },
};

export function isRichType(type: OutboundMessageType): type is RichOutboundType {
  return type in RICH_TYPES;
}

// Copies the structured field that matches the API type into a provider neutral content object.
// Internal ids (catalog, flow, message) are still local here and resolved later. Returns null when
// the field for the type is missing.
export function richContentFromInput(input: SendMessageInput): RichContent | null {
  switch (input.type) {
    case 'BUTTONS':
      return input.buttons ? { kind: 'buttons', ...input.buttons } : null;
    case 'LIST':
      return input.list ? { kind: 'list', ...input.list } : null;
    case 'CTA_URL':
      return input.ctaUrl ? { kind: 'cta_url', ...input.ctaUrl } : null;
    case 'PRODUCT':
      return input.product ? { kind: 'product', ...input.product } : null;
    case 'PRODUCT_LIST':
      return input.productList ? { kind: 'product_list', ...input.productList } : null;
    case 'CATALOG':
      return input.catalog ? { kind: 'catalog', ...input.catalog } : null;
    case 'LOCATION_REQUEST':
      return input.locationRequest ? { kind: 'location_request', ...input.locationRequest } : null;
    case 'REACTION':
      return input.reaction ? { kind: 'reaction', ...input.reaction } : null;
    case 'CONTACTS':
      return input.contacts ? { kind: 'contacts', contacts: input.contacts } : null;
    case 'FLOW':
      return input.flow
        ? {
            kind: 'flow',
            ...input.flow,
            flowToken: input.flow.flowToken ?? '',
            flowAction: input.flow.flowAction ?? 'navigate',
          }
        : null;
    default:
      return null;
  }
}

// Text stored in Message.body so inbox previews and search work for rich messages.
export function richBody(content: RichContent): string | null {
  switch (content.kind) {
    case 'reaction':
      return content.emoji || null;
    case 'contacts':
      return content.contacts.map((c) => c.name.formattedName).join(', ') || null;
    default:
      return content.body ?? null;
  }
}
