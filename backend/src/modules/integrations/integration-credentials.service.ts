import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Integration } from '@prisma/client';
import { EncryptionService } from '../../infra/crypto/encryption.service';
import {
  ConnectorConfig,
  ConnectorCredentials,
  IntegrationConnector,
} from './connectors/connector.interface';

const SECRET_CONFIG_KEY = /secret|password|token|credential|apikey|api_key|private/i;

export type PublicIntegration = Omit<
  Integration,
  'credentialsCiphertext' | 'webhookSecretCiphertext'
> & {
  webhookUrl: string | null;
};

// Owns the encryption boundary for integrations. Services call these helpers rather than touching
// the ciphertext columns so secrets cannot leak into responses or logs by accident.
@Injectable()
export class IntegrationCredentialsService {
  constructor(
    private readonly encryption: EncryptionService,
    private readonly config: ConfigService,
  ) {}

  encrypt(credentials: ConnectorCredentials | undefined): string | null {
    if (!credentials || Object.keys(credentials).length === 0) {
      return null;
    }
    return this.encryption.encryptJson(credentials).ciphertext;
  }

  decrypt(integration: Pick<Integration, 'credentialsCiphertext'>): ConnectorCredentials {
    if (!integration.credentialsCiphertext) {
      return {};
    }
    return this.encryption.decryptJson<ConnectorCredentials>(integration.credentialsCiphertext);
  }

  encryptSecret(secret: string | undefined): string | null {
    return secret ? this.encryption.encrypt(secret).ciphertext : null;
  }

  decryptSecret(integration: Pick<Integration, 'webhookSecretCiphertext'>): string | null {
    return integration.webhookSecretCiphertext
      ? this.encryption.decrypt(integration.webhookSecretCiphertext)
      : null;
  }

  // The webhook secret lives in its own column. Connectors name the credential field that holds
  // it so the caller can split the bundle without knowing provider specifics.
  splitWebhookSecret(
    connector: IntegrationConnector,
    credentials: ConnectorCredentials | undefined,
  ): { credentials: ConnectorCredentials; webhookSecret?: string } {
    const copy = { ...(credentials ?? {}) };
    const field = connector.webhookSecretField;
    if (!field || !copy[field]) {
      return { credentials: copy };
    }
    const webhookSecret = copy[field];
    delete copy[field];
    return { credentials: copy, webhookSecret };
  }

  // Credentials passed to connectors include the webhook secret again so validation sees the
  // same shape the tenant submitted.
  forConnector(integration: Integration, connector: IntegrationConnector): ConnectorCredentials {
    const credentials = this.decrypt(integration);
    const secret = this.decryptSecret(integration);
    if (connector.webhookSecretField && secret) {
      credentials[connector.webhookSecretField] = secret;
    }
    return credentials;
  }

  webhookUrl(
    integration: Pick<Integration, 'id' | 'provider'>,
    supportsWebhooks: boolean,
  ): string | null {
    if (!supportsWebhooks) {
      return null;
    }
    const appUrl = (this.config.get<string>('appUrl') ?? 'http://localhost:3000').replace(
      /\/$/,
      '',
    );
    return `${appUrl}/api/v1/webhooks/integrations/${integration.provider.toLowerCase()}/${integration.id}`;
  }

  sanitizeConfig(config: unknown): ConnectorConfig {
    const source = config && typeof config === 'object' ? (config as ConnectorConfig) : {};
    const out: ConnectorConfig = {};
    for (const [key, value] of Object.entries(source)) {
      out[key] = SECRET_CONFIG_KEY.test(key) ? '[REDACTED]' : value;
    }
    return out;
  }

  toPublic(integration: Integration, connector: IntegrationConnector): PublicIntegration {
    const { credentialsCiphertext: _c, webhookSecretCiphertext: _w, ...rest } = integration;
    return {
      ...rest,
      config: this.sanitizeConfig(integration.config) as never,
      webhookUrl: this.webhookUrl(integration, connector.supportsWebhooks),
    };
  }
}
