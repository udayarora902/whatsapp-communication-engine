// The marker appended to prefilled WhatsApp text so the first inbound message can be attributed.
// It sits on its own line and reads like an order reference, which customers rarely edit.
export const REFERENCE_TOKEN_PREFIX = '(ref: ';
export const REFERENCE_TOKEN_SUFFIX = ')';
export const REFERENCE_TOKEN_SEPARATOR = '\n';
export const WIDGET_REFERENCE_PREFIX = 'W-';
export const WIDGET_REFERENCE_KEY_LENGTH = 10;

export const SLUG_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const SLUG_LENGTH = 8;

const TOKEN_PATTERN = /\(ref:\s*(W-[A-Za-z0-9]{10}|[A-Za-z0-9]{8})\s*\)/;

export type ParsedReference =
  { kind: 'entry_link'; slug: string } | { kind: 'widget'; publicKeyPrefix: string };

export function buildReferenceToken(code: string): string {
  return `${REFERENCE_TOKEN_PREFIX}${code}${REFERENCE_TOKEN_SUFFIX}`;
}

export function widgetReferenceCode(publicKey: string): string {
  return `${WIDGET_REFERENCE_PREFIX}${publicKey.slice(0, WIDGET_REFERENCE_KEY_LENGTH)}`;
}

export function appendReferenceToken(text: string | null | undefined, code: string): string {
  const base = (text ?? '').trim();
  const token = buildReferenceToken(code);
  return base.length > 0 ? `${base}${REFERENCE_TOKEN_SEPARATOR}${token}` : token;
}

export function parseReferenceToken(text: string | null | undefined): ParsedReference | null {
  if (!text) {
    return null;
  }
  const match = TOKEN_PATTERN.exec(text);
  if (!match) {
    return null;
  }
  const code = match[1];
  if (code.startsWith(WIDGET_REFERENCE_PREFIX)) {
    return { kind: 'widget', publicKeyPrefix: code.slice(WIDGET_REFERENCE_PREFIX.length) };
  }
  // Slugs are generated upper case; customers or keyboards sometimes change the case.
  return { kind: 'entry_link', slug: code.toUpperCase() };
}

export function buildWaMeUrl(phoneDigits: string, text: string): string {
  return `https://wa.me/${phoneDigits}?text=${encodeURIComponent(text)}`;
}
