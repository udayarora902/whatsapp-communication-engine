import { CSAT_REPLY_PREFIX } from './messaging.contracts';

// Normalizes the three ways a customer can tap a choice on WhatsApp into one shape that
// automation, CSAT surveys and commerce flows can match on without knowing provider payloads.
export interface InboundReply {
  kind: 'button' | 'list' | 'template_button';
  id: string | null;
  title: string | null;
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function obj(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

// Survey answers from the inbox CSAT feature use reply ids prefixed with csat: and must not
// reopen the conversation they rate. Template quick replies are included because surveys sent
// outside the service window use a template with quick reply payloads.
export function isCsatReply(reply: InboundReply | null): boolean {
  return reply?.id?.startsWith(CSAT_REPLY_PREFIX) === true;
}

export function extractInboundReply(
  interactive: Record<string, unknown> | undefined,
): InboundReply | null {
  if (!interactive) {
    return null;
  }
  const button = obj(interactive.button_reply);
  if (Object.keys(button).length > 0) {
    return { kind: 'button', id: str(button.id), title: str(button.title) };
  }
  const list = obj(interactive.list_reply);
  if (Object.keys(list).length > 0) {
    return { kind: 'list', id: str(list.id), title: str(list.title) };
  }
  // Template quick reply buttons arrive as { payload, text } on the "button" message type.
  if ('payload' in interactive || 'text' in interactive) {
    return { kind: 'template_button', id: str(interactive.payload), title: str(interactive.text) };
  }
  return null;
}
