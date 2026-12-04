import { ApiError, describeError } from '@/lib/api/client';

export interface SsoDomain {
  domain: string;
  verified: boolean;
  verificationRecord: string;
}

export interface CertificateSummary {
  fingerprint: string;
  notAfter: string | null;
  expiresInDays: number | null;
}

export interface SsoConnection {
  id: string;
  protocol: 'OIDC' | 'SAML';
  name: string;
  domains: SsoDomain[];
  defaultRoleKey: string;
  autoProvision: boolean;
  enforced: boolean;
  isActive: boolean;
  trustIdpMfa: boolean;
  warnings?: string[];
  oidc?: { issuer: string; clientId: string; scopes: string[]; clientSecretSet: boolean; redirectUri: string };
  saml?: {
    idpEntityId: string;
    idpSsoUrl: string;
    idpSloUrl?: string | null;
    certificates?: CertificateSummary[];
    spEntityId: string;
    acsUrl: string;
    sloUrl?: string | null;
    metadataUrl?: string;
  };
}

export const SSO_KEY = ['settings', 'sso'];
export const CERT_WARNING_DAYS = 30;

// Certificates that need a person: already expired or inside the warning window.
export function expiringCertificates(c: SsoConnection): CertificateSummary[] {
  return (c.saml?.certificates ?? []).filter((cert) => cert.expiresInDays !== null && cert.expiresInDays <= CERT_WARNING_DAYS);
}

export function describeSsoError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'SSO_DOMAIN_UNVERIFIED') return 'Verify at least one domain before enforcing single sign on.';
    if (error.code === 'SSO_DOMAIN_TAKEN') return 'Another workspace already uses one of these domains for single sign on.';
    if (error.code === 'SSO_DOMAIN_VERIFICATION_FAILED')
      return 'The TXT record was not found yet. DNS changes can take up to an hour to appear; try again later.';
  }
  return describeError(error);
}

// Splits pasted PEM text into separate certificates so rollover sets can be given in one box.
export function splitPem(text: string): string[] {
  const blocks = text.match(/-----BEGIN [A-Z ]+-----[\s\S]+?-----END [A-Z ]+-----/g);
  return blocks?.map((b) => b.trim()) ?? (text.trim() ? [text.trim()] : []);
}
