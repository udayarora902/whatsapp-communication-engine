import { createHmac } from 'node:crypto';

// RFC 6238 TOTP with SHA-1, six digits and a 30 second step, the parameters the API advertises in
// its otpauth URL. Implemented here so the rehearsal acts like an authenticator app.

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Decode(input) {
  const clean = input.replace(/=+$/, '').replace(/\s+/g, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const out = [];
  for (const char of clean) {
    const index = ALPHABET.indexOf(char);
    if (index < 0) {
      throw new Error(`invalid base32 character ${char}`);
    }
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function hotp(secret, counter) {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const digest = createHmac('sha1', secret).update(message).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    (digest[offset + 1] << 16) |
    (digest[offset + 2] << 8) |
    digest[offset + 3];
  return String(binary % 1_000_000).padStart(6, '0');
}

// stepOffset lets the caller use the next time step: the server rejects a code from a step it has
// already accepted, and its verification window tolerates one step of clock drift.
export function totp(secretBase32, stepOffset = 0, timeMs = Date.now()) {
  const step = Math.floor(timeMs / 1000 / 30) + stepOffset;
  return hotp(base32Decode(secretBase32), step);
}
