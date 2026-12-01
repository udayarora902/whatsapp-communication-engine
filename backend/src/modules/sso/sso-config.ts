import { SsoConnection } from '@prisma/client';
import { EncryptionService } from '../../infra/crypto/encryption.service';

export interface SsoCommonConfig {
  verifiedDomains: string[];
  // Per domain random token published as a TXT record to prove control of the domain.
  domainTokens: Record<string, string>;
  // When true an SSO login satisfies the organization's MFA requirement and skips the app's own
  // TOTP challenge, because the identity provider is trusted to enforce MFA itself.
  trustIdpMfa: boolean;
  // Users who may still sign in with a password while SSO is enforced (break glass owners).
  breakGlassUserIds: string[];
}

export interface OidcConfig extends SsoCommonConfig {
  protocol: 'OIDC';
  issuer: string;
  clientId: string;
  clientSecret: string;
  scopes: string[];
  // Honoured only when NODE_ENV is test, so suites can run a provider stub on 127.0.0.1.
  allowPrivateTargets: boolean;
}

export interface SamlConfig extends SsoCommonConfig {
  protocol: 'SAML';
  idpEntityId: string;
  idpSsoUrl: string;
  // First trusted certificate, kept for connections written before certificate rollover.
  idpCertificate: string;
  // Every trusted certificate, idpCertificate included. A signature verifying against any
  // unexpired one is accepted, which lets an IdP roll its signing key without downtime.
  idpCertificates?: string[];
  // IdP SingleLogoutService endpoint (HTTP-Redirect binding). Enables SP initiated logout.
  idpSloUrl?: string;
  wantAssertionsSigned: boolean;
  emailAttribute?: string;
}

export type SsoConfig = OidcConfig | SamlConfig;

export interface DecodedConnection {
  connection: SsoConnection;
  config: SsoConfig;
}

export function decodeConfig(encryption: EncryptionService, connection: SsoConnection): SsoConfig {
  const raw = encryption.decryptJson<SsoConfig>(connection.configCiphertext);
  return {
    ...raw,
    verifiedDomains: raw.verifiedDomains ?? [],
    domainTokens: raw.domainTokens ?? {},
    trustIdpMfa: raw.trustIdpMfa ?? true,
    breakGlassUserIds: raw.breakGlassUserIds ?? [],
  };
}

export function encodeConfig(encryption: EncryptionService, config: SsoConfig): string {
  return encryption.encryptJson(config).ciphertext;
}
