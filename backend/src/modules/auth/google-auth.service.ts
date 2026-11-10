import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpClientService } from '../../infra/http/http-client.service';
import { DomainError } from '../../common/errors/domain.errors';

export interface GoogleIdentity {
  googleId: string;
  email: string;
  emailVerified: boolean;
  fullName: string;
  avatarUrl?: string;
}

interface TokenInfoResponse {
  aud?: string;
  sub?: string;
  email?: string;
  email_verified?: string | boolean;
  name?: string;
  picture?: string;
  exp?: string;
}

@Injectable()
export class GoogleAuthService {
  private readonly clientId?: string;

  constructor(
    private readonly http: HttpClientService,
    config: ConfigService,
  ) {
    this.clientId = config.get<string>('auth.googleClientId');
  }

  get isConfigured(): boolean {
    return Boolean(this.clientId);
  }

  async verifyIdToken(idToken: string): Promise<GoogleIdentity> {
    if (!this.clientId) {
      throw new DomainError(
        'GOOGLE_NOT_CONFIGURED',
        'Google sign-in is not configured',
        HttpStatus.NOT_IMPLEMENTED,
      );
    }
    const url = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`;
    const res = await this.http.requestJson<TokenInfoResponse>(url, {
      timeoutMs: 5000,
      retries: 1,
    });
    const info = res.body;
    if (res.status !== 200 || !info?.sub || !info.email) {
      throw new DomainError(
        'GOOGLE_TOKEN_INVALID',
        'Google token could not be verified',
        HttpStatus.UNAUTHORIZED,
      );
    }
    if (info.aud !== this.clientId) {
      throw new DomainError(
        'GOOGLE_TOKEN_INVALID',
        'Google token audience mismatch',
        HttpStatus.UNAUTHORIZED,
      );
    }
    return {
      googleId: info.sub,
      email: info.email.toLowerCase(),
      emailVerified: info.email_verified === true || info.email_verified === 'true',
      fullName: info.name ?? info.email,
      avatarUrl: info.picture,
    };
  }
}
