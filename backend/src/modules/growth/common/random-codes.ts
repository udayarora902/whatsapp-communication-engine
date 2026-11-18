import { randomInt } from 'node:crypto';
import { SLUG_ALPHABET, SLUG_LENGTH } from './reference-token';

const KEY_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
export const PUBLIC_KEY_LENGTH = 24;

function randomString(alphabet: string, length: number): string {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += alphabet[randomInt(alphabet.length)];
  }
  return out;
}

// Slugs avoid look-alike characters because people type them from printed QR posters.
export function generateSlug(): string {
  return randomString(SLUG_ALPHABET, SLUG_LENGTH);
}

export function generatePublicKey(): string {
  return randomString(KEY_ALPHABET, PUBLIC_KEY_LENGTH);
}
