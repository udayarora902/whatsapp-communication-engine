import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export function generateWebhookSecret(): string {
  return `whs_${randomBytes(24).toString('hex')}`;
}

export function signWebhookBody(secret: string, rawBody: Buffer | string): string {
  return createHmac('sha256', secret).update(rawBody).digest('hex');
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

// Accepts either an X-Signature header (hex HMAC SHA256 of the raw body, optional sha256= prefix)
// or a shared token in the query string. Both compare in constant time.
export function verifyWebhookRequest(input: {
  secret: string;
  rawBody: Buffer | string;
  signatureHeader?: string;
  queryToken?: string;
}): boolean {
  if (input.signatureHeader) {
    const provided = input.signatureHeader
      .replace(/^sha256=/i, '')
      .trim()
      .toLowerCase();
    return safeEqual(provided, signWebhookBody(input.secret, input.rawBody));
  }
  if (input.queryToken) {
    return safeEqual(input.queryToken, input.secret);
  }
  return false;
}
