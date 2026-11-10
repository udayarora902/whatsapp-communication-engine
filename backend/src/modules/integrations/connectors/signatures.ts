import { createHmac, timingSafeEqual } from 'node:crypto';

export function hmacSha256(
  secret: string,
  payload: Buffer | string,
  encoding: 'hex' | 'base64',
): string {
  return createHmac('sha256', secret).update(payload).digest(encoding);
}

// Both inputs are compared as fixed-length digests so the comparison cost does not depend on
// where the first mismatching byte is.
export function safeEqual(expected: string, provided: string | undefined): boolean {
  if (!provided) {
    return false;
  }
  const a = Buffer.from(expected);
  const b = Buffer.from(provided);
  if (a.length !== b.length) {
    return false;
  }
  return timingSafeEqual(a, b);
}

export function verifyHmac(
  secret: string,
  payload: Buffer | string,
  provided: string | undefined,
  encoding: 'hex' | 'base64',
): boolean {
  if (!secret || !provided) {
    return false;
  }
  return safeEqual(hmacSha256(secret, payload, encoding), provided.trim());
}
