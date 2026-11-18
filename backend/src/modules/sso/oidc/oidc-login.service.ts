import { Injectable } from '@nestjs/common';
import { RedisService } from '../../../infra/redis/redis.service';
import { SsoDirectoryService } from '../directory/sso-directory.service';
import { domainMatches, emailDomain } from '../domains';
import { hashState, SsoStartResult, VerifiedSsoIdentity } from '../login/sso-identity';
import { DecodedConnection, OidcConfig } from '../sso-config';
import { ssoErrors } from '../sso.errors';
import { SsoUrls } from '../sso-urls';
import { IdTokenError, verifyIdToken } from './id-token';
import { OidcProviderService } from './oidc-provider.service';
import { createPkcePair, randomUrlToken } from './pkce';

const STATE_TTL_SECONDS = 600;

interface StoredState {
  connectionId: string;
  nonce: string;
  verifier: string;
}

export interface OidcCallbackQuery {
  code?: string;
  state?: string;
  error?: string;
}

@Injectable()
export class OidcLoginService {
  constructor(
    private readonly provider: OidcProviderService,
    private readonly directory: SsoDirectoryService,
    private readonly redis: RedisService,
    private readonly urls: SsoUrls,
  ) {}

  // Authorization code flow with state, nonce and PKCE S256, all kept server side for ten minutes
  // under a hash of the state so a Redis dump does not reveal live state values.
  async start(found: DecodedConnection, email: string): Promise<SsoStartResult> {
    const config = found.config as OidcConfig;
    const metadata = await this.provider.metadata(config);
    const state = randomUrlToken(32);
    const nonce = randomUrlToken(32);
    const pkce = createPkcePair();
    const stored: StoredState = {
      connectionId: found.connection.id,
      nonce,
      verifier: pkce.verifier,
    };
    await this.redis.setJson(this.stateKey(state), stored, STATE_TTL_SECONDS);
    const url = new URL(metadata.authorization_endpoint);
    const params: Record<string, string> = {
      response_type: 'code',
      client_id: config.clientId,
      redirect_uri: this.urls.oidcRedirectUri(),
      scope: config.scopes.join(' '),
      state,
      nonce,
      code_challenge: pkce.challenge,
      code_challenge_method: pkce.method,
      login_hint: email,
    };
    for (const [name, value] of Object.entries(params)) {
      url.searchParams.set(name, value);
    }
    return { redirectUrl: url.toString(), state };
  }

  async callback(query: OidcCallbackQuery): Promise<VerifiedSsoIdentity> {
    if (query.error) {
      throw ssoErrors.providerError({ reason: query.error.replace(/[^a-z_]/gi, '').slice(0, 64) });
    }
    if (!query.state || !query.code) {
      throw ssoErrors.stateInvalid();
    }
    const raw = await this.redis.client.getdel(this.stateKey(query.state));
    if (!raw) {
      throw ssoErrors.stateInvalid();
    }
    const stored = JSON.parse(raw) as StoredState;
    const found = await this.directory.findActive(stored.connectionId);
    if (!found || found.config.protocol !== 'OIDC') {
      throw ssoErrors.notConfigured();
    }
    const config = found.config;
    const metadata = await this.provider.metadata(config);
    const idToken = await this.provider.exchangeCode(
      config,
      metadata,
      query.code,
      stored.verifier,
      this.urls.oidcRedirectUri(),
    );
    const claims = await verifyIdToken(
      idToken,
      (kid, alg) => this.provider.signingKey(config, metadata.jwks_uri, kid, alg),
      { issuer: config.issuer, clientId: config.clientId, nonce: stored.nonce },
    ).catch((error: unknown) => {
      throw error instanceof IdTokenError ? ssoErrors.tokenInvalid(error.message) : error;
    });
    if (!claims.email) {
      throw ssoErrors.tokenInvalid('The ID token has no email claim');
    }
    if (claims.emailVerified === false) {
      throw ssoErrors.emailNotVerified();
    }
    if (!domainMatches(emailDomain(claims.email), config.verifiedDomains)) {
      throw ssoErrors.domainNotAllowed();
    }
    return {
      connection: found.connection,
      config,
      protocol: 'OIDC',
      subject: claims.sub,
      email: claims.email,
      fullName: claims.name,
      state: query.state,
    };
  }

  private stateKey(state: string): string {
    return this.redis.key('sso', 'oidc-state', hashState(state));
  }
}
