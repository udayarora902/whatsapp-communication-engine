import { createHash, createPublicKey, KeyObject, X509Certificate } from 'node:crypto';
import { assertSigningKey } from './xml-dsig';

export interface IdpKey {
  key: KeyObject;
  fingerprint: string;
  // Null for a bare public key, which carries no validity period.
  notAfter: Date | null;
}

export interface CertificateSummary {
  fingerprint: string;
  notAfter: string | null;
  expiresInDays: number | null;
}

const BARE_BASE64 = /^[A-Za-z0-9+/=\s]+$/;
const DAY_MS = 86_400_000;
export const CERTIFICATE_WARNING_DAYS = 30;

// Accepts a PEM certificate, a PEM public key, or the bare base64 certificate body that IdP
// metadata often shows. The certificate mainly carries the key; its end date is still honoured so
// an IdP key that was meant to retire stops being trusted on time.
export function parseIdpKey(input: string): IdpKey {
  const text = input.trim();
  if (text.includes('BEGIN PUBLIC KEY')) {
    const key = createPublicKey(text);
    assertSigningKey(key);
    const der = key.export({ type: 'spki', format: 'der' });
    return { key, fingerprint: createHash('sha256').update(der).digest('hex'), notAfter: null };
  }
  const pem = text.includes('BEGIN CERTIFICATE')
    ? text
    : BARE_BASE64.test(text)
      ? `-----BEGIN CERTIFICATE-----\n${text.replace(/\s+/g, '')}\n-----END CERTIFICATE-----`
      : text;
  const certificate = new X509Certificate(pem);
  assertSigningKey(certificate.publicKey);
  return {
    key: certificate.publicKey,
    fingerprint: certificate.fingerprint256.replace(/:/g, '').toLowerCase(),
    notAfter: new Date(certificate.validTo),
  };
}

export function isExpired(key: IdpKey, now = new Date()): boolean {
  return key.notAfter !== null && key.notAfter.getTime() <= now.getTime();
}

// The trusted certificate set of a SAML connection. idpCertificates holds the list during a
// rollover; idpCertificate is the single certificate of connections configured before that.
export function idpCertificatesOf(config: {
  idpCertificate?: string;
  idpCertificates?: string[];
}): string[] {
  const all = [...(config.idpCertificates ?? []), config.idpCertificate ?? ''];
  return [...new Set(all.map((pem) => pem.trim()).filter(Boolean))];
}

// Keys a signature may verify against right now. Expired certificates are skipped, so after a
// rollover only the new key keeps working once the old certificate ends.
export function activeIdpKeys(certificates: string[], now = new Date()): KeyObject[] {
  return certificates
    .map((pem) => parseIdpKey(pem))
    .filter((key) => !isExpired(key, now))
    .map((key) => key.key);
}

export function summarizeCertificates(
  certificates: string[],
  now = new Date(),
): { certificates: CertificateSummary[]; warnings: string[] } {
  const summaries: CertificateSummary[] = [];
  const warnings: string[] = [];
  for (const pem of certificates) {
    const key = parseIdpKey(pem);
    const days = key.notAfter
      ? Math.floor((key.notAfter.getTime() - now.getTime()) / DAY_MS)
      : null;
    summaries.push({
      fingerprint: key.fingerprint,
      notAfter: key.notAfter?.toISOString() ?? null,
      expiresInDays: days,
    });
    if (key.notAfter && isExpired(key, now)) {
      warnings.push(`IdP certificate ${key.fingerprint.slice(0, 16)} has expired`);
    } else if (days !== null && days < CERTIFICATE_WARNING_DAYS) {
      warnings.push(
        `IdP certificate ${key.fingerprint.slice(0, 16)} expires on ` +
          `${key.notAfter?.toISOString().slice(0, 10)}; add the next certificate before then`,
      );
    }
  }
  return { certificates: summaries, warnings };
}
