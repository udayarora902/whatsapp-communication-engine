import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, KeyObject } from 'node:crypto';
import { HttpClientService, HttpRequestOptions } from '../../../infra/http/http-client.service';
import { RedisService } from '../../../infra/redis/redis.service';
import { OidcConfig } from '../sso-config';
import { ssoErrors } from '../sso.errors';
import { IdTokenError } from './id-token';
import { Jwk, JwsAlgorithm, jwkToPublicKey } from './jwk';

export interface OidcMetadata {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
}

const CACHE_SECONDS = 3600;
const JWKS_REFRESH_COOLDOWN_SECONDS = 30;

function hash(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 32);
}

// Talks to an OpenID provider: discovery and JWKS (both cached for an hour in Redis) and the
// authorization code exchange. All calls go through the SSRF guarded client.
@Injectable()
export class OidcProviderService {
  private readonly logger = new Logger(OidcProviderService.name);
  private readonly testEnv: boolean;

  constructor(
    private readonly http: HttpClientService,
    private readonly redis: RedisService,
    config: ConfigService,
  ) {
    this.testEnv = config.get<string>('env') === 'test';
  }

  async metadata(config: OidcConfig): Promise<OidcMetadata> {
    const key = this.redis.key('sso', 'oidc-discovery', hash(config.issuer));
    const cached = await this.redis.getJson<OidcMetadata>(key);
    if (cached) {
      return cached;
    }
    const url = `${config.issuer}/.well-known/openid-configuration`;
    const body = await this.getJson<Partial<OidcMetadata>>(url, config);
    const valid =
      body?.issuer === config.issuer &&
      [body.authorization_endpoint, body.token_endpoint, body.jwks_uri].every((endpoint) =>
        this.isAllowedEndpoint(endpoint, config),
      );
    if (!valid) {
      throw ssoErrors.providerError({ reason: 'discovery_document_invalid' });
    }
    const metadata: OidcMetadata = {
      issuer: body.issuer as string,
      authorization_endpoint: body.authorization_endpoint as string,
      token_endpoint: body.token_endpoint as string,
      jwks_uri: body.jwks_uri as string,
    };
    await this.redis.setJson(key, metadata, CACHE_SECONDS);
    return metadata;
  }

  // Looks the key up in the cached JWKS and refetches once when the kid is unknown, which is how
  // providers roll keys. A cooldown stops tokens with random kids from hammering the provider.
  async signingKey(
    config: OidcConfig,
    jwksUri: string,
    kid: string | undefined,
    alg: JwsAlgorithm,
  ): Promise<KeyObject> {
    const cacheKey = this.redis.key('sso', 'oidc-jwks', hash(jwksUri));
    let keys = await this.redis.getJson<Jwk[]>(cacheKey);
    let found = keys ? selectKey(keys, kid, alg) : null;
    if (!found) {
      const cooldown = this.redis.key('sso', 'oidc-jwks-refresh', hash(jwksUri));
      const allowed =
        !keys ||
        (await this.redis.client.set(cooldown, '1', 'EX', JWKS_REFRESH_COOLDOWN_SECONDS, 'NX')) ===
          'OK';
      if (allowed) {
        const body = await this.getJson<{ keys?: Jwk[] }>(jwksUri, config);
        keys = Array.isArray(body?.keys) ? body.keys.slice(0, 50) : [];
        await this.redis.setJson(cacheKey, keys, CACHE_SECONDS);
        found = selectKey(keys, kid, alg);
      }
    }
    if (!found) {
      throw new IdTokenError('No matching signing key in the provider JWKS');
    }
    return found;
  }

  // Authorization code grant with client_secret_post and the PKCE verifier. No retries: codes are
  // single use, so a retried request would fail anyway and could mask the real error.
  async exchangeCode(
    config: OidcConfig,
    metadata: OidcMetadata,
    code: string,
    verifier: string,
    redirectUri: string,
  ): Promise<string> {
    const form = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      client_id: config.clientId,
      client_secret: config.clientSecret,
      code_verifier: verifier,
    });
    const response = await this.http
      .requestJson<{ id_token?: unknown }>(metadata.token_endpoint, {
        ...this.netOptions(config),
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
        retries: 0,
        timeoutMs: 10000,
      })
      .catch(() => {
        throw ssoErrors.providerError({ reason: 'token_endpoint_unreachable' });
      });
    const idToken = response.body?.id_token;
    if (response.status !== 200 || typeof idToken !== 'string') {
      this.logger.warn(`OIDC token exchange failed with status ${response.status}`);
      throw ssoErrors.providerError({ reason: 'token_exchange_failed', status: response.status });
    }
    return idToken;
  }

  netOptions(config: OidcConfig): Pick<HttpRequestOptions, 'enforcePublicTarget' | 'allowHttp'> {
    const override = config.allowPrivateTargets && this.testEnv;
    return { enforcePublicTarget: !override, allowHttp: override };
  }

  private isAllowedEndpoint(endpoint: unknown, config: OidcConfig): boolean {
    if (typeof endpoint !== 'string') {
      return false;
    }
    try {
      const url = new URL(endpoint);
      return (
        url.protocol === 'https:' ||
        (this.netOptions(config).allowHttp === true && url.protocol === 'http:')
      );
    } catch {
      return false;
    }
  }

  private async getJson<T>(url: string, config: OidcConfig): Promise<T | null> {
    try {
      const response = await this.http.requestJson<T>(url, {
        ...this.netOptions(config),
        timeoutMs: 5000,
        retries: 1,
      });
      return response.status === 200 && typeof response.body === 'object' ? response.body : null;
    } catch {
      throw ssoErrors.providerError({ reason: 'provider_unreachable' });
    }
  }
}

export function selectKey(
  keys: Jwk[],
  kid: string | undefined,
  alg: JwsAlgorithm,
): KeyObject | null {
  const kty = alg === 'RS256' ? 'RSA' : 'EC';
  const candidates = keys.filter(
    (k) =>
      k.kty === kty &&
      (k.alg === undefined || k.alg === alg) &&
      (kid === undefined || k.kid === kid),
  );
  if (candidates.length === 0 || (kid === undefined && candidates.length !== 1)) {
    return null;
  }
  try {
    return jwkToPublicKey(candidates[0]);
  } catch {
    return null;
  }
}
