import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EncryptionService } from '../../../../infra/crypto/encryption.service';
import { HttpClientService } from '../../../../infra/http/http-client.service';
import { RedisService } from '../../../../infra/redis/redis.service';
import { ValidationDomainError } from '../../../../common/errors/domain.errors';
import { IntegrationCredentialsInvalidError } from '../../integrations.errors';

export const GOOGLE_AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GOOGLE_SHEETS_SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/spreadsheets',
];
// Tokens are refreshed a minute early so a request never races the expiry on Google's side.
const EXPIRY_SKEW_SECONDS = 60;

export interface GoogleTokenResponse {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  scope?: string;
  id_token?: string;
  error?: string;
}

// OAuth 2.0 against Google with offline access. The refresh token is stored encrypted with the
// integration credentials; short lived access tokens are cached in Redis (encrypted, keyed by a
// hash of the refresh token) until shortly before they expire.
@Injectable()
export class GoogleOAuthClient {
  constructor(
    private readonly http: HttpClientService,
    private readonly config: ConfigService,
    private readonly redis: RedisService,
    private readonly encryption: EncryptionService,
  ) {}

  appCredentials(): { clientId: string; clientSecret: string } {
    const clientId = this.config.get<string>('auth.googleClientId');
    const clientSecret = this.config.get<string>('auth.googleClientSecret');
    if (!clientId || !clientSecret) {
      throw new ValidationDomainError('Google OAuth is not configured on this server');
    }
    return { clientId, clientSecret };
  }

  redirectUri(): string {
    const appUrl = this.config.get<string>('appUrl') ?? 'http://localhost:3000';
    return `${appUrl.replace(/\/$/, '')}/api/v1/integrations/oauth/google-sheets/callback`;
  }

  // prompt=consent forces Google to return a refresh token even when the user granted access
  // before, which offline access alone does not guarantee.
  installUrl(state: string): string {
    const { clientId } = this.appCredentials();
    const url = new URL(GOOGLE_AUTHORIZE_URL);
    url.searchParams.set('client_id', clientId);
    url.searchParams.set('redirect_uri', this.redirectUri());
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', GOOGLE_SHEETS_SCOPES.join(' '));
    url.searchParams.set('access_type', 'offline');
    url.searchParams.set('prompt', 'consent');
    url.searchParams.set('include_granted_scopes', 'true');
    url.searchParams.set('state', state);
    return url.toString();
  }

  async exchangeCode(code: string): Promise<GoogleTokenResponse & { refresh_token: string }> {
    const { clientId, clientSecret } = this.appCredentials();
    const body = await this.tokenRequest({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: this.redirectUri(),
      grant_type: 'authorization_code',
    });
    if (!body.refresh_token) {
      throw new IntegrationCredentialsInvalidError('Google did not return a refresh token');
    }
    if (body.access_token && body.expires_in) {
      await this.cacheAccessToken(body.refresh_token, body.access_token, body.expires_in);
    }
    return body as GoogleTokenResponse & { refresh_token: string };
  }

  async accessToken(refreshToken: string): Promise<string> {
    const cached = await this.redis.client.get(this.cacheKey(refreshToken));
    if (cached) {
      return this.encryption.decrypt(cached);
    }
    const { clientId, clientSecret } = this.appCredentials();
    const body = await this.tokenRequest({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    });
    if (!body.access_token) {
      throw new IntegrationCredentialsInvalidError('Google did not return an access token');
    }
    await this.cacheAccessToken(refreshToken, body.access_token, body.expires_in ?? 3600);
    return body.access_token;
  }

  async forgetAccessToken(refreshToken: string): Promise<void> {
    await this.redis.del(this.cacheKey(refreshToken));
  }

  private async tokenRequest(params: Record<string, string>): Promise<GoogleTokenResponse> {
    const response = await this.http.requestJson<GoogleTokenResponse>(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
      timeoutMs: 10000,
      retries: 1,
    });
    if (response.status >= 300) {
      // Only Google's error code is surfaced; the response may echo request parameters.
      throw new IntegrationCredentialsInvalidError('Google rejected the token request', {
        status: response.status,
        error: typeof response.body?.error === 'string' ? response.body.error : undefined,
      });
    }
    return response.body ?? {};
  }

  private async cacheAccessToken(refreshToken: string, token: string, expiresIn: number) {
    const ttl = Math.max(1, Math.floor(expiresIn) - EXPIRY_SKEW_SECONDS);
    const ciphertext = this.encryption.encrypt(token).ciphertext;
    await this.redis.client.set(this.cacheKey(refreshToken), ciphertext, 'EX', ttl);
  }

  private cacheKey(refreshToken: string): string {
    const digest = createHash('sha256').update(refreshToken).digest('hex').slice(0, 32);
    return this.redis.key('integrations', 'google', 'access-token', digest);
  }
}

// The id_token comes straight from Google's token endpoint over TLS, so its claims are only
// decoded, not verified, to label the integration with the Google account email.
export function emailFromIdToken(idToken: string | undefined): string | undefined {
  const payload = idToken?.split('.')[1];
  if (!payload) {
    return undefined;
  }
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      email?: unknown;
    };
    return typeof claims.email === 'string' ? claims.email : undefined;
  } catch {
    return undefined;
  }
}
