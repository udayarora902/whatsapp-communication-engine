import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IntegrationProvider } from '@prisma/client';
import { HttpClientService } from '../../../../infra/http/http-client.service';
import { ValidationDomainError } from '../../../../common/errors/domain.errors';
import { IntegrationCredentialsInvalidError } from '../../integrations.errors';
import {
  ConnectorAuthType,
  ConnectorConfig,
  ConnectorCredentials,
  CredentialValidationResult,
  HealthCheckResult,
  headerValue,
  IntegrationConnector,
  NormalizedIntegrationEvent,
  OAuthCallbackInput,
  OAuthResult,
  WebhookHeaders,
} from '../connector.interface';
import { hmacSha256, safeEqual, verifyHmac } from '../signatures';
import { parseShopifyWebhook } from './shopify.parser';

export const SHOPIFY_SHOP_REGEX = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i;
export const SHOPIFY_API_VERSION = '2025-01';
export const SHOPIFY_WEBHOOK_TOPICS = [
  'orders/create',
  'orders/cancelled',
  'orders/fulfilled',
  'fulfillments/create',
  'fulfillments/update',
  'refunds/create',
  'checkouts/create',
  'checkouts/update',
  'customers/create',
  'products/update',
  'products/delete',
  'app/uninstalled',
];
// write_orders and write_discounts back the commerce flow actions (tag, cancel, note, discount);
// read_products feeds the product catalog sync.
const SHOPIFY_SCOPES =
  'read_orders,write_orders,read_customers,read_checkouts,write_discounts,write_webhooks,read_products';
const HMAC_HEADER = 'x-shopify-hmac-sha256';

export function assertShopDomain(shop: string | undefined): string {
  const normalized = (shop ?? '').trim().toLowerCase();
  if (!SHOPIFY_SHOP_REGEX.test(normalized)) {
    throw new ValidationDomainError('shop must be a *.myshopify.com domain');
  }
  return normalized;
}

// Shopify signs OAuth callbacks with an HMAC over the sorted query string minus the hmac itself.
export function shopifyQueryHmac(query: Record<string, string>, secret: string): string {
  const message = Object.keys(query)
    .filter((key) => key !== 'hmac' && key !== 'signature')
    .sort()
    .map((key) => `${key}=${query[key]}`)
    .join('&');
  return hmacSha256(secret, message, 'hex');
}

@Injectable()
export class ShopifyConnector implements IntegrationConnector {
  readonly provider = IntegrationProvider.SHOPIFY;
  readonly authType: ConnectorAuthType = 'oauth';
  readonly supportedAuthTypes: ConnectorAuthType[] = ['oauth', 'api_key'];
  readonly supportsWebhooks = true;
  readonly webhookSecretField = 'webhookSecret';

  constructor(
    private readonly http: HttpClientService,
    private readonly config: ConfigService,
  ) {}

  private appCredentials(): { apiKey: string; apiSecret: string } {
    const apiKey = this.config.get<string>('integrations.shopifyApiKey');
    const apiSecret = this.config.get<string>('integrations.shopifyApiSecret');
    if (!apiKey || !apiSecret) {
      throw new ValidationDomainError('Shopify OAuth is not configured on this server');
    }
    return { apiKey, apiSecret };
  }

  private callbackUrl(): string {
    const appUrl = this.config.get<string>('appUrl') ?? 'http://localhost:3000';
    return `${appUrl.replace(/\/$/, '')}/api/v1/integrations/oauth/shopify/callback`;
  }

  getInstallUrl(state: string, params: Record<string, string>): string {
    const shop = assertShopDomain(params.shop);
    const { apiKey } = this.appCredentials();
    const url = new URL(`https://${shop}/admin/oauth/authorize`);
    url.searchParams.set('client_id', apiKey);
    url.searchParams.set('scope', SHOPIFY_SCOPES);
    url.searchParams.set('redirect_uri', this.callbackUrl());
    url.searchParams.set('state', state);
    return url.toString();
  }

  async completeOAuth(input: OAuthCallbackInput): Promise<OAuthResult> {
    const shop = assertShopDomain(input.query.shop);
    const { apiKey, apiSecret } = this.appCredentials();
    if (!safeEqual(shopifyQueryHmac(input.query, apiSecret), input.query.hmac)) {
      throw new IntegrationCredentialsInvalidError('Shopify callback signature is invalid');
    }
    const response = await this.http.requestJson<{ access_token?: string; scope?: string }>(
      `https://${shop}/admin/oauth/access_token`,
      {
        method: 'POST',
        body: { client_id: apiKey, client_secret: apiSecret, code: input.code },
        retries: 1,
      },
    );
    const accessToken = response.body?.access_token;
    if (response.status >= 300 || !accessToken) {
      throw new IntegrationCredentialsInvalidError('Shopify rejected the OAuth code exchange', {
        status: response.status,
      });
    }
    return {
      credentials: { accessToken, shop },
      externalAccountId: shop,
      webhookSecret: apiSecret,
      config: { shop, scope: response.body.scope ?? SHOPIFY_SCOPES },
    };
  }

  async setupWebhooks(credentials: ConnectorCredentials, webhookUrl: string): Promise<void> {
    const shop = assertShopDomain(credentials.shop);
    for (const topic of SHOPIFY_WEBHOOK_TOPICS) {
      const response = await this.http.requestJson(this.adminUrl(shop, 'webhooks.json'), {
        method: 'POST',
        headers: this.authHeaders(credentials),
        body: { webhook: { topic, address: webhookUrl, format: 'json' } },
        retries: 1,
      });
      // Shopify answers 422 when the topic is already registered for this address.
      if (response.status >= 300 && response.status !== 422) {
        throw new IntegrationCredentialsInvalidError(
          `Could not register Shopify webhook ${topic}`,
          {
            status: response.status,
          },
        );
      }
    }
  }

  async validateCredentials(
    credentials: ConnectorCredentials,
  ): Promise<CredentialValidationResult> {
    try {
      const shop = assertShopDomain(credentials.shop);
      if (!credentials.accessToken) {
        return { ok: false, error: 'accessToken is required' };
      }
      const response = await this.http.requestJson<{ shop?: { name?: string; email?: string } }>(
        this.adminUrl(shop, 'shop.json'),
        { headers: this.authHeaders(credentials), retries: 1 },
      );
      if (response.status !== 200) {
        return { ok: false, error: `Shopify responded with status ${response.status}` };
      }
      return {
        ok: true,
        externalAccountId: shop,
        details: { shopName: response.body?.shop?.name },
      };
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
  }

  verifyWebhook(rawBody: Buffer, headers: WebhookHeaders, secret: string): boolean {
    return verifyHmac(secret, rawBody, headerValue(headers, HMAC_HEADER), 'base64');
  }

  parseWebhook(
    payload: unknown,
    headers: WebhookHeaders,
    _config: ConnectorConfig,
  ): NormalizedIntegrationEvent[] {
    return parseShopifyWebhook(payload, headers);
  }

  async healthCheck(credentials: ConnectorCredentials): Promise<HealthCheckResult> {
    const result = await this.validateCredentials(credentials);
    return { healthy: result.ok, details: result.details, error: result.error };
  }

  async disconnect(credentials: ConnectorCredentials): Promise<void> {
    if (!credentials.shop || !credentials.accessToken) {
      return;
    }
    const shop = assertShopDomain(credentials.shop);
    const list = await this.http.requestJson<{ webhooks?: Array<{ id: number; address: string }> }>(
      this.adminUrl(shop, 'webhooks.json'),
      { headers: this.authHeaders(credentials), retries: 0 },
    );
    const ours = (list.body?.webhooks ?? []).filter((w) =>
      w.address.includes('/webhooks/integrations/shopify/'),
    );
    for (const webhook of ours) {
      await this.http.requestJson(this.adminUrl(shop, `webhooks/${webhook.id}.json`), {
        method: 'DELETE',
        headers: this.authHeaders(credentials),
        retries: 0,
      });
    }
  }

  private adminUrl(shop: string, path: string): string {
    return `https://${shop}/admin/api/${SHOPIFY_API_VERSION}/${path}`;
  }

  private authHeaders(credentials: ConnectorCredentials): Record<string, string> {
    return { 'X-Shopify-Access-Token': credentials.accessToken };
  }
}
