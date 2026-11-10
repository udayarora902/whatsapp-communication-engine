import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DomainError } from '../../../../common/errors/domain.errors';
import { ProviderPhoneNumber } from '../provider.interface';
import { MetaGraphClient } from './meta-graph.client';

export interface DebugTokenInfo {
  isValid: boolean;
  appId?: string;
  scopes: string[];
  // Granular scopes carry the WABA ids the business shared with the app during signup.
  granularScopes: Array<{ scope: string; targetIds: string[] }>;
  expiresAt?: number;
}

interface DebugTokenResponse {
  data?: {
    app_id?: string;
    is_valid?: boolean;
    expires_at?: number;
    scopes?: string[];
    granular_scopes?: Array<{ scope?: string; target_ids?: string[] }>;
  };
}

interface PhoneNumberRecord {
  id?: string;
  display_phone_number?: string;
  verified_name?: string;
  quality_rating?: string;
  messaging_limit_tier?: string;
  status?: string;
}

export const PHONE_NUMBER_FIELDS =
  'id,display_phone_number,verified_name,quality_rating,messaging_limit_tier,status';

// Graph calls specific to Embedded Signup. Every call goes through MetaGraphClient so retries,
// the circuit breaker and Meta error mapping apply uniformly.
@Injectable()
export class MetaEmbeddedSignupApi {
  constructor(
    private readonly graph: MetaGraphClient,
    private readonly config: ConfigService,
  ) {}

  appCredentials(): { appId: string; appSecret: string } {
    const appId = this.config.get<string>('meta.appId');
    const appSecret = this.config.get<string>('meta.appSecret');
    if (!appId || !appSecret) {
      throw new DomainError(
        'META_APP_NOT_CONFIGURED',
        'Meta app credentials are not configured on this platform',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    return { appId, appSecret };
  }

  async exchangeCode(code: string): Promise<string> {
    const { appId, appSecret } = this.appCredentials();
    const response = await this.graph.call<{ access_token?: string }>('oauth/access_token', null, {
      query: { client_id: appId, client_secret: appSecret, code },
      retries: 0,
    });
    if (!response.access_token) {
      throw new DomainError(
        'META_CODE_EXCHANGE_FAILED',
        'Meta did not return a business token for this code',
        HttpStatus.BAD_GATEWAY,
      );
    }
    return response.access_token;
  }

  // debug_token must be called with an app access token, which Graph accepts as appId|appSecret.
  async debugToken(inputToken: string): Promise<DebugTokenInfo> {
    const { appId, appSecret } = this.appCredentials();
    const response = await this.graph.call<DebugTokenResponse>(
      'debug_token',
      `${appId}|${appSecret}`,
      {
        query: { input_token: inputToken },
      },
    );
    const data = response.data ?? {};
    return {
      isValid: data.is_valid === true,
      appId: data.app_id,
      expiresAt: data.expires_at,
      scopes: Array.isArray(data.scopes) ? data.scopes : [],
      granularScopes: (data.granular_scopes ?? [])
        .filter((g) => typeof g.scope === 'string')
        .map((g) => ({ scope: String(g.scope), targetIds: (g.target_ids ?? []).map(String) })),
    };
  }

  async listPhoneNumbers(wabaId: string, token: string): Promise<ProviderPhoneNumber[]> {
    const response = await this.graph.call<{ data?: PhoneNumberRecord[] }>(
      `${wabaId}/phone_numbers`,
      token,
      { query: { fields: PHONE_NUMBER_FIELDS } },
    );
    return (response.data ?? [])
      .filter((p) => p.id && p.display_phone_number)
      .map((p) => ({
        phoneNumberId: String(p.id),
        displayPhoneNumber: String(p.display_phone_number),
        verifiedName: p.verified_name,
        qualityRating: p.quality_rating,
        messagingLimitTier: p.messaging_limit_tier,
        status: p.status,
      }));
  }

  async registerPhoneNumber(phoneNumberId: string, token: string, pin: string): Promise<boolean> {
    const response = await this.graph.call<{ success?: boolean }>(
      `${phoneNumberId}/register`,
      token,
      {
        method: 'POST',
        body: { messaging_product: 'whatsapp', pin },
        retries: 0,
      },
    );
    return response.success === true;
  }

  async subscribeApp(wabaId: string, token: string): Promise<boolean> {
    const response = await this.graph.call<{ success?: boolean }>(
      `${wabaId}/subscribed_apps`,
      token,
      {
        method: 'POST',
        retries: 0,
      },
    );
    return response.success === true;
  }
}
