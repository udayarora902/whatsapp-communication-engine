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
