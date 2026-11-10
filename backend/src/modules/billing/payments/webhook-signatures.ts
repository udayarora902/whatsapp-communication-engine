import { createHmac, timingSafeEqual } from 'node:crypto';

export const STRIPE_SIGNATURE_TOLERANCE_SECONDS = 300;

export function hmacSha256Hex(secret: string, payload: string | Buffer): string {
  return createHmac('sha256', secret).update(payload).digest('hex');
}

export function safeEqualHex(a: string, b: string): boolean {
  if (!/^[0-9a-f]+$/i.test(a) || !/^[0-9a-f]+$/i.test(b) || a.length !== b.length) {
    return false;
  }
  return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

// Razorpay signs the raw body with the webhook secret and sends the hex digest in X-Razorpay-Signature.
export function verifyRazorpaySignature(
  rawBody: Buffer,
  signature: string | undefined,
  secret: string,
): boolean {
  if (!signature) {
    return false;
  }
  return safeEqualHex(hmacSha256Hex(secret, rawBody), signature.trim());
}

export interface StripeSignatureHeader {
  timestamp: number;
  signatures: string[];
}

export function parseStripeSignatureHeader(
  header: string | undefined,
): StripeSignatureHeader | null {
  if (!header) {
    return null;
  }
  let timestamp = Number.NaN;
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const [key, value] = part.trim().split('=', 2);
    if (key === 't') {
      timestamp = Number(value);
    } else if (key === 'v1' && value) {
      signatures.push(value);
    }
  }
  if (!Number.isFinite(timestamp) || signatures.length === 0) {
    return null;
  }
  return { timestamp, signatures };
}

export function stripeSignedPayload(timestamp: number, rawBody: Buffer): Buffer {
  return Buffer.concat([Buffer.from(`${timestamp}.`), rawBody]);
}

// Stripe signs "<timestamp>.<raw body>" and the timestamp must be recent to defeat replays.
export function verifyStripeSignature(
  rawBody: Buffer,
  header: string | undefined,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
  toleranceSeconds = STRIPE_SIGNATURE_TOLERANCE_SECONDS,
): boolean {
  const parsed = parseStripeSignatureHeader(header);
  if (!parsed) {
    return false;
  }
  if (Math.abs(nowSeconds - parsed.timestamp) > toleranceSeconds) {
    return false;
  }
  const expected = hmacSha256Hex(secret, stripeSignedPayload(parsed.timestamp, rawBody));
  return parsed.signatures.some((candidate) => safeEqualHex(expected, candidate));
}

export function buildStripeSignatureHeader(
  rawBody: Buffer,
  secret: string,
  timestamp: number,
): string {
  return `t=${timestamp},v1=${hmacSha256Hex(secret, stripeSignedPayload(timestamp, rawBody))}`;
}

export function parseJsonBody(rawBody: Buffer): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(rawBody.toString('utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

export function asNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return undefined;
}
