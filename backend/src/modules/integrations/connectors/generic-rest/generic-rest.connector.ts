import { Injectable } from '@nestjs/common';
import { IntegrationProvider } from '@prisma/client';
import { HttpClientService } from '../../../../infra/http/http-client.service';
import {
  asString,
  ConnectorAuthType,
  ConnectorConfig,
  ConnectorCredentials,
  CredentialValidationResult,
  HealthCheckResult,
  IntegrationConnector,
  NormalizedIntegrationEvent,
} from '../connector.interface';

// Outbound only connector for tenant APIs: a base url plus a static auth header. Automations use
// it to call the tenant's own systems. It never receives webhooks.
@Injectable()
export class GenericRestConnector implements IntegrationConnector {
  readonly provider = IntegrationProvider.GENERIC_REST;
  readonly authType: ConnectorAuthType = 'api_key';
  readonly supportedAuthTypes: ConnectorAuthType[] = ['api_key'];
  readonly supportsWebhooks = false;

  constructor(private readonly http: HttpClientService) {}

  async validateCredentials(
    credentials: ConnectorCredentials,
    config: ConnectorConfig,
  ): Promise<CredentialValidationResult> {
    if (!credentials.baseUrl) {
      return { ok: false, error: 'baseUrl is required' };
    }
    try {
      const base = new URL(credentials.baseUrl);
      if (base.protocol !== 'https:') {
        return { ok: false, error: 'baseUrl must use https' };
      }
      const healthPath = asString(config.healthPath) ?? '/';
      const url = new URL(healthPath, base).toString();
      const response = await this.http.requestJson(url, {
        headers: this.authHeaders(credentials),
        retries: 1,
        timeoutMs: 8000,
        enforcePublicTarget: true,
      });
      if (response.status >= 400) {
        return { ok: false, error: `Health endpoint responded with status ${response.status}` };
      }
      return { ok: true, externalAccountId: base.host, details: { status: response.status } };
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
  }

  verifyWebhook(): boolean {
    return false;
  }

  parseWebhook(): NormalizedIntegrationEvent[] {
    return [];
  }

  async healthCheck(
    credentials: ConnectorCredentials,
    config: ConnectorConfig,
  ): Promise<HealthCheckResult> {
    const result = await this.validateCredentials(credentials, config);
    return { healthy: result.ok, details: result.details, error: result.error };
  }

  authHeaders(credentials: ConnectorCredentials): Record<string, string> {
    if (!credentials.authHeaderName || !credentials.authHeaderValue) {
      return {};
    }
    return { [credentials.authHeaderName]: credentials.authHeaderValue };
  }
}
