import { generateKeyPairSync } from 'node:crypto';
import { applyUpdate, buildConfig } from '../connections/connection-config';
import { SamlConfig } from '../sso-config';
import {
  activeIdpKeys,
  idpCertificatesOf,
  parseIdpKey,
  summarizeCertificates,
} from './idp-certificate';
import { SamlValidationError } from './saml-errors';
import { validateSamlResponse } from './saml-response';
import { buildSignedTestResponse } from './testing/saml-test-signer';
import { buildTestCertificate } from './testing/test-certificate';

const DAY = 86_400_000;
const NOW = Date.now();
const oldKey = generateKeyPairSync('rsa', { modulusLength: 2048 });
const newKey = generateKeyPairSync('rsa', { modulusLength: 2048 });
const cert = (key: typeof oldKey, fromDays: number, toDays: number) =>
  buildTestCertificate(key, {
    notBefore: new Date(NOW + fromDays * DAY),
    notAfter: new Date(NOW + toDays * DAY),
  });
const oldCert = cert(oldKey, -300, 10);
const newCert = cert(newKey, -1, 700);
const expiredCert = cert(oldKey, -400, -1);

const ENDPOINTS = {
  idpEntityId: 'https://idp.example.com/entity',
  spEntityId: 'https://api.example.com/sp',
  acsUrl: 'https://api.example.com/acs',
};
const signedBy = (key: typeof oldKey) =>
  buildSignedTestResponse(
    { ...ENDPOINTS, inResponseTo: '_r', email: 'a@example.com' },
    key.privateKey,
  );
const verdict = (xml: string, certificates: string[]) => {
  try {
    validateSamlResponse(xml, {
      ...ENDPOINTS,
      key: activeIdpKeys(certificates),
      wantAssertionsSigned: true,
    });
    return 'ACCEPTED';
  } catch (error) {
    return error instanceof SamlValidationError ? error.reason : String(error);
  }
};

describe('IdP certificate rollover', () => {
  it('parses generated certificates with their end date', () => {
    const parsed = parseIdpKey(oldCert);
    expect(parsed.notAfter?.getTime()).toBeCloseTo(NOW + 10 * DAY, -4);
    expect(
      parseIdpKey(oldKey.publicKey.export({ type: 'spki', format: 'pem' }) as string).notAfter,
    ).toBeNull();
  });

  it('accepts a signature from either certificate while both are trusted', () => {
    expect(verdict(signedBy(oldKey), [oldCert, newCert])).toBe('ACCEPTED');
    expect(verdict(signedBy(newKey), [oldCert, newCert])).toBe('ACCEPTED');
    expect(verdict(signedBy(oldKey), [newCert])).toBe('SIGNATURE_INVALID');
  });

  it('stops trusting a certificate once it has expired', () => {
    expect(activeIdpKeys([expiredCert, newCert])).toHaveLength(1);
    expect(verdict(signedBy(oldKey), [expiredCert, newCert])).toBe('SIGNATURE_INVALID');
    expect(activeIdpKeys([expiredCert])).toEqual([]);
  });

  it('merges the legacy single certificate with the list without duplicates', () => {
    expect(idpCertificatesOf({ idpCertificate: oldCert })).toEqual([oldCert.trim()]);
    expect(
      idpCertificatesOf({ idpCertificate: oldCert, idpCertificates: [newCert, oldCert] }),
    ).toEqual([newCert.trim(), oldCert.trim()]);
  });

  it('warns about certificates expiring within 30 days or already expired', () => {
    const summary = summarizeCertificates([oldCert, newCert, expiredCert]);
    expect(summary.certificates.map((c) => c.expiresInDays)).toEqual([9, 699, -2]);
    expect(summary.warnings).toHaveLength(2);
    expect(summary.warnings[0]).toMatch(/expires on \d{4}-\d{2}-\d{2}/);
    expect(summary.warnings[1]).toMatch(/has expired/);
    expect(summarizeCertificates([newCert]).warnings).toEqual([]);
  });
});

describe('SAML connection certificate settings', () => {
  const create = (saml: Record<string, unknown>) =>
    buildConfig(
      {
        protocol: 'SAML',
        name: 'x',
        domains: ['example.com'],
        saml: { idpEntityId: 'e', idpSsoUrl: 'https://idp/sso', ...saml },
      } as never,
      ['example.com'],
      true,
    ) as SamlConfig;

  it('rejects expired certificates and connections without any certificate', () => {
    expect(() => create({ idpCertificate: expiredCert })).toThrow('has expired');
    expect(() => create({ idpCertificates: [newCert, expiredCert] })).toThrow('has expired');
    expect(() => create({})).toThrow('idpCertificates');
  });

  it('replaces the trusted set on update and keeps it otherwise', () => {
    const config = create({ idpCertificate: oldCert, idpSloUrl: 'https://idp/slo' });
    expect(config.idpCertificates).toEqual([oldCert.trim()]);
    const rolled = applyUpdate(
      config,
      { saml: { idpCertificates: [oldCert, newCert] } },
      null,
      true,
    ) as SamlConfig;
    expect(rolled.idpCertificates).toEqual([oldCert.trim(), newCert.trim()]);
    expect(rolled.idpCertificate).toBe(oldCert.trim());
    expect(rolled.idpSloUrl).toBe('https://idp/slo');
    const kept = applyUpdate(
      rolled,
      { saml: { emailAttribute: 'mail' } },
      null,
      true,
    ) as SamlConfig;
    expect(kept.idpCertificates).toEqual(rolled.idpCertificates);
    const retired = applyUpdate(
      kept,
      { saml: { idpCertificate: newCert } },
      null,
      true,
    ) as SamlConfig;
    expect(retired.idpCertificates).toEqual([newCert.trim()]);
  });
});
