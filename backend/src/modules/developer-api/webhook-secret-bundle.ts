import {
  DELIVERY_HEADER,
  EVENT_HEADER,
  SIGNATURE_HEADER,
  TIMESTAMP_HEADER,
} from './webhook-signature';

// The schema has a single encrypted column per subscription. It used to hold the signing secret as
// plain text; it now holds a JSON bundle with the secret and optional custom headers (which often
// carry bearer tokens, so they are encrypted too). Legacy values are read transparently and are
// rewritten in the new format on the next update or rotation.
export interface WebhookSecretBundle {
  secret: string;
  headers: Record<string, string>;
}

export const MAX_CUSTOM_HEADERS = 10;
const HEADER_NAME = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
const HEADER_VALUE_MAX = 1024;
const RESERVED_HEADERS = new Set(
  [
    'content-type',
    'content-length',
    'host',
    'user-agent',
    'connection',
    'keep-alive',
    'transfer-encoding',
    'te',
    'trailer',
    'upgrade',
    'expect',
    SIGNATURE_HEADER,
    EVENT_HEADER,
    DELIVERY_HEADER,
    TIMESTAMP_HEADER,
  ].map((h) => h.toLowerCase()),
);

export function encodeSecretBundle(bundle: WebhookSecretBundle): string {
  return JSON.stringify({ v: 1, secret: bundle.secret, headers: bundle.headers });
}

export function decodeSecretBundle(plaintext: string): WebhookSecretBundle {
  if (plaintext.startsWith('{')) {
    try {
      const parsed = JSON.parse(plaintext) as { secret?: unknown; headers?: unknown };
      if (typeof parsed.secret === 'string') {
        return { secret: parsed.secret, headers: sanitizeStoredHeaders(parsed.headers) };
      }
    } catch {
      // Not a bundle. Secrets are generated with a whsec_ prefix, so fall through to legacy.
    }
  }
  return { secret: plaintext, headers: {} };
}

function sanitizeStoredHeaders(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  const out: Record<string, string> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (typeof item === 'string') {
      out[key] = item;
    }
  }
  return out;
}

// Returns readable problems; an empty list means the headers can be stored and sent.
export function validateCustomHeaders(headers: Record<string, unknown>): string[] {
  const errors: string[] = [];
  const entries = Object.entries(headers);
  if (entries.length > MAX_CUSTOM_HEADERS) {
    errors.push(`at most ${MAX_CUSTOM_HEADERS} custom headers are allowed`);
  }
  const seen = new Set<string>();
  for (const [name, value] of entries) {
    const lower = name.toLowerCase();
    if (!HEADER_NAME.test(name)) {
      errors.push(`header name ${name.slice(0, 64)} is invalid`);
    } else if (RESERVED_HEADERS.has(lower) || lower.startsWith('proxy-')) {
      errors.push(`header ${name} is reserved`);
    } else if (seen.has(lower)) {
      errors.push(`header ${name} is duplicated`);
    }
    seen.add(lower);
    if (typeof value !== 'string' || value.length > HEADER_VALUE_MAX || /[\r\n\0]/.test(value)) {
      errors.push(
        `header ${name.slice(0, 64)} must be a single line of at most ${HEADER_VALUE_MAX} characters`,
      );
    }
  }
  return errors;
}
