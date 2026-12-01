import { randomBytes } from 'node:crypto';
import { SsoConnection } from '@prisma/client';
import { isPublicEmailDomain, normalizeDomain, verificationRecord } from '../domains';
import {
  CreateSsoConnectionDto,
  UpdateOidcSettingsDto,
  UpdateSamlSettingsDto,
  UpdateSsoConnectionDto,
} from '../dto/sso-connections.dto';
import {
  idpCertificatesOf,
  isExpired,
  parseIdpKey,
  summarizeCertificates,
} from '../saml/idp-certificate';
import { OidcConfig, SamlConfig, SsoConfig } from '../sso-config';
import { ssoErrors } from '../sso.errors';
import { SsoUrls } from '../sso-urls';

const DEFAULT_SCOPES = ['openid', 'email', 'profile'];

export function normalizeDomains(raw: string[]): string[] {
  const out = new Set<string>();
  for (const value of raw) {
    const domain = normalizeDomain(value);
    if (!domain) {
      throw ssoErrors.configInvalid(`Invalid domain ${value.slice(0, 80)}`);
    }
    if (isPublicEmailDomain(domain)) {
      throw ssoErrors.configInvalid(`Public email domains cannot be claimed: ${domain}`);
    }
    out.add(domain);
  }
  return [...out];
}

function newToken(): string {
  return randomBytes(18).toString('base64url');
}

// Keeps verification state for domains that stay, issues fresh tokens for new ones and forgets
// removed ones, so re-adding a domain always needs a new DNS proof.
export function reconcileDomains(config: SsoConfig, domains: string[]): SsoConfig {
  const domainTokens: Record<string, string> = {};
  for (const domain of domains) {
    domainTokens[domain] = config.domainTokens[domain] ?? newToken();
  }
  return {
    ...config,
    domainTokens,
    verifiedDomains: config.verifiedDomains.filter((d) => domains.includes(d)),
  };
}

function assertIssuer(issuer: string, allowHttp: boolean): string {
  const url = new URL(issuer);
  if (url.protocol !== 'https:' && !(allowHttp && url.protocol === 'http:')) {
    throw ssoErrors.configInvalid('The OIDC issuer must use https');
  }
  if (url.search || url.hash) {
    throw ssoErrors.configInvalid('The OIDC issuer must not have a query or fragment');
  }
  return issuer.replace(/\/+$/, '');
}

function assertCertificate(pem: string): string {
  let parsed;
  try {
    parsed = parseIdpKey(pem);
  } catch {
    throw ssoErrors.configInvalid(
      'The IdP certificate must be an RSA certificate of 2048 bits or more',
    );
  }
  if (isExpired(parsed)) {
    throw ssoErrors.configInvalid(
      `The IdP certificate ${parsed.fingerprint.slice(0, 16)} has expired`,
    );
  }
  return pem.trim();
}

// idpCertificates replaces the trusted set; a lone idpCertificate (the older field) replaces it
// with that one certificate; neither keeps the previous set. Certificates that already expired
// are rejected when they are supplied, not when they were stored earlier and lapse later.
function samlCertificates(settings: UpdateSamlSettingsDto, previous: SamlConfig | null): string[] {
  if (settings.idpCertificates) {
    const supplied = [settings.idpCertificate ?? '', ...settings.idpCertificates];
    return idpCertificatesOf({ idpCertificates: supplied }).map(assertCertificate);
  }
  if (settings.idpCertificate) {
    return [assertCertificate(settings.idpCertificate)];
  }
  return previous ? idpCertificatesOf(previous) : [];
}

function buildOidc(settings: UpdateOidcSettingsDto, previous: OidcConfig | null, testEnv: boolean) {
  const allowPrivateTargets =
    settings.allowPrivateTargets ?? previous?.allowPrivateTargets ?? false;
  const issuer = settings.issuer ?? previous?.issuer;
  const clientId = settings.clientId ?? previous?.clientId;
  const clientSecret = settings.clientSecret ?? previous?.clientSecret;
  if (!issuer || !clientId || !clientSecret) {
    throw ssoErrors.configInvalid('OIDC connections need issuer, clientId and clientSecret');
  }
  const scopes = settings.scopes ?? previous?.scopes ?? DEFAULT_SCOPES;
  return {
    protocol: 'OIDC' as const,
    issuer: assertIssuer(issuer, allowPrivateTargets && testEnv),
    clientId,
    clientSecret,
    scopes: scopes.includes('openid') ? scopes : ['openid', ...scopes],
    allowPrivateTargets,
  };
}

function buildSaml(settings: UpdateSamlSettingsDto, previous: SamlConfig | null) {
  const idpEntityId = settings.idpEntityId ?? previous?.idpEntityId;
  const idpSsoUrl = settings.idpSsoUrl ?? previous?.idpSsoUrl;
  const certificates = samlCertificates(settings, previous);
  if (!idpEntityId || !idpSsoUrl || certificates.length === 0) {
    throw ssoErrors.configInvalid(
      'SAML connections need idpEntityId, idpSsoUrl and idpCertificate or idpCertificates',
    );
  }
  return {
    protocol: 'SAML' as const,
    idpEntityId,
    idpSsoUrl,
    idpCertificate: certificates[0],
    idpCertificates: certificates,
    idpSloUrl: settings.idpSloUrl ?? previous?.idpSloUrl,
    wantAssertionsSigned: settings.wantAssertionsSigned ?? previous?.wantAssertionsSigned ?? true,
    emailAttribute: settings.emailAttribute ?? previous?.emailAttribute,
  };
}

export function buildConfig(
  dto: CreateSsoConnectionDto,
  domains: string[],
  testEnv: boolean,
): SsoConfig {
  const common = {
    verifiedDomains: [],
    domainTokens: {},
    trustIdpMfa: dto.trustIdpMfa ?? true,
    breakGlassUserIds: dto.breakGlassUserIds ?? [],
  };
  const config: SsoConfig =
    dto.protocol === 'OIDC'
      ? { ...common, ...buildOidc(dto.oidc ?? {}, null, testEnv) }
      : { ...common, ...buildSaml(dto.saml ?? {}, null) };
  return reconcileDomains(config, domains);
}

export function applyUpdate(
  config: SsoConfig,
  dto: UpdateSsoConnectionDto,
  domains: string[] | null,
  testEnv: boolean,
): SsoConfig {
  let next: SsoConfig = {
    ...config,
    trustIdpMfa: dto.trustIdpMfa ?? config.trustIdpMfa,
    breakGlassUserIds: dto.breakGlassUserIds ?? config.breakGlassUserIds,
  };
  if (next.protocol === 'OIDC' && dto.oidc) {
    next = { ...next, ...buildOidc(dto.oidc, next, testEnv) };
  } else if (next.protocol === 'SAML' && dto.saml) {
    next = { ...next, ...buildSaml(dto.saml, next) };
  } else if (dto.oidc || dto.saml) {
    throw ssoErrors.configInvalid('Settings do not match the connection protocol');
  }
  return domains ? reconcileDomains(next, domains) : next;
}

export function toView(connection: SsoConnection, config: SsoConfig, urls: SsoUrls) {
  const base = {
    id: connection.id,
    protocol: connection.protocol,
    name: connection.name,
    domains: connection.domains.map((domain) => ({
      domain,
      verified: config.verifiedDomains.includes(domain),
      verificationRecord: verificationRecord(config.domainTokens[domain] ?? ''),
    })),
    defaultRoleKey: connection.defaultRoleKey,
    autoProvision: connection.autoProvision,
    enforced: connection.enforced,
    isActive: connection.isActive,
    trustIdpMfa: config.trustIdpMfa,
    breakGlassUserIds: config.breakGlassUserIds,
    createdAt: connection.createdAt,
    updatedAt: connection.updatedAt,
  };
  if (config.protocol === 'OIDC') {
    return {
      ...base,
      warnings: [] as string[],
      oidc: {
        issuer: config.issuer,
        clientId: config.clientId,
        scopes: config.scopes,
        clientSecretSet: config.clientSecret.length > 0,
        redirectUri: urls.oidcRedirectUri(),
      },
    };
  }
  const { certificates, warnings } = summarizeCertificates(idpCertificatesOf(config));
  return {
    ...base,
    warnings,
    saml: {
      idpEntityId: config.idpEntityId,
      idpSsoUrl: config.idpSsoUrl,
      idpSloUrl: config.idpSloUrl ?? null,
      wantAssertionsSigned: config.wantAssertionsSigned,
      emailAttribute: config.emailAttribute ?? null,
      certificateFingerprint: certificates[0]?.fingerprint ?? null,
      certificates,
      spEntityId: urls.samlSpEntityId(connection.id),
      acsUrl: urls.samlAcsUrl(connection.id),
      sloUrl: config.idpSloUrl ? urls.samlSloUrl(connection.id) : null,
      metadataUrl: urls.samlSpEntityId(connection.id),
    },
  };
}
