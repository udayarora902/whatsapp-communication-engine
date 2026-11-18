import { createHash, createPublicKey, KeyObject, X509Certificate } from 'node:crypto';
import { assertSigningKey } from './xml-dsig';

export interface IdpKey {
  key: KeyObject;
  fingerprint: string;
}

const BARE_BASE64 = /^[A-Za-z0-9+/=\s]+$/;

// Accepts a PEM certificate, a PEM public key, or the bare base64 certificate body that IdP
// metadata often shows. Certificate validity dates are not enforced, matching common SAML
// practice where the certificate only carries the key.
export function parseIdpKey(input: string): IdpKey {
  const text = input.trim();
  if (text.includes('BEGIN PUBLIC KEY')) {
    const key = createPublicKey(text);
    assertSigningKey(key);
    const der = key.export({ type: 'spki', format: 'der' });
    return { key, fingerprint: createHash('sha256').update(der).digest('hex') };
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
  };
}
