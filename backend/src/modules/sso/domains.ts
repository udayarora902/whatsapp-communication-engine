import { timingSafeEqual } from 'node:crypto';

const DOMAIN = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export const VERIFICATION_PREFIX = 'whatsapp-communication-engine-verification=';

// Consumer mailbox providers can never be claimed: verifying DNS for them is impossible anyway,
// and refusing early gives a clear error instead of a verification that can never succeed.
const PUBLIC_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'yahoo.com',
  'icloud.com',
  'me.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
  'gmx.com',
  'yandex.com',
  'zoho.com',
  'rediffmail.com',
]);

export function normalizeDomain(raw: string): string | null {
  const domain = raw.trim().toLowerCase().replace(/\.$/, '');
  return DOMAIN.test(domain) ? domain : null;
}

export function isPublicEmailDomain(domain: string): boolean {
  return PUBLIC_EMAIL_DOMAINS.has(domain);
}

export function emailDomain(email: string): string | null {
  const at = email.lastIndexOf('@');
  if (at <= 0 || at === email.length - 1) {
    return null;
  }
  return normalizeDomain(email.slice(at + 1));
}

// Exact matching only: a verified acme.com does not cover eu.acme.com. Subdomains are claimed
// and verified separately, so a subsidiary's mail domain is never captured by accident.
export function domainMatches(domain: string | null, verifiedDomains: readonly string[]): boolean {
  return domain !== null && verifiedDomains.includes(domain);
}

export function verificationRecord(token: string): string {
  return `${VERIFICATION_PREFIX}${token}`;
}

// TXT records arrive as arrays of character strings which DNS splits at 255 bytes; they are
// joined before comparing, and compared in constant time.
export function txtRecordsContain(records: string[][], token: string): boolean {
  const expected = Buffer.from(verificationRecord(token));
  let found = false;
  for (const chunks of records) {
    const candidate = Buffer.from(chunks.join('').trim());
    if (candidate.length === expected.length && timingSafeEqual(candidate, expected)) {
      found = true;
    }
  }
  return found;
}
