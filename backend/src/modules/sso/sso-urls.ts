import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

// Public URLs of the service provider side, derived from APP_URL so they match what is registered
// at the identity provider.
@Injectable()
export class SsoUrls {
  private readonly apiBase: string;
  private readonly frontendUrl: string;

  constructor(config: ConfigService) {
    const appUrl = (config.get<string>('appUrl') ?? 'http://localhost:3000').replace(/\/+$/, '');
    const prefix = (config.get<string>('apiPrefix') ?? 'api').replace(/^\/+|\/+$/g, '');
    this.apiBase = `${appUrl}/${prefix}/v1/auth/sso`;
    this.frontendUrl = (config.get<string>('security.frontendUrl') ?? '').replace(/\/+$/, '');
  }

  oidcRedirectUri(): string {
    return `${this.apiBase}/oidc/callback`;
  }

  samlSpEntityId(connectionId: string): string {
    return `${this.apiBase}/saml/${connectionId}/metadata`;
  }

  samlAcsUrl(connectionId: string): string {
    return `${this.apiBase}/saml/${connectionId}/acs`;
  }

  samlSloUrl(connectionId: string): string {
    return `${this.apiBase}/saml/${connectionId}/slo`;
  }

  frontendLoggedOut(params: Record<string, string>): string {
    return `${this.frontendUrl}/sso/logged-out?${new URLSearchParams(params).toString()}`;
  }

  frontendComplete(params: Record<string, string>): string {
    return `${this.frontendUrl}/sso/complete?${new URLSearchParams(params).toString()}`;
  }
}
