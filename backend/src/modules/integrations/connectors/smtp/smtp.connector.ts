import { Injectable } from '@nestjs/common';
import { IntegrationProvider } from '@prisma/client';
import {
  ConnectorAuthType,
  ConnectorCredentials,
  CredentialValidationResult,
  HealthCheckResult,
  IntegrationConnector,
  NormalizedIntegrationEvent,
} from '../connector.interface';
import { SmtpClient, SmtpClientOptions, SmtpMessage } from './smtp-client';

export function smtpOptionsFrom(credentials: ConnectorCredentials): SmtpClientOptions {
  return {
    host: credentials.host,
    port: Number(credentials.port || 587),
    secure: credentials.secure === 'true' || credentials.port === '465',
    user: credentials.user || undefined,
    password: credentials.password || undefined,
    timeoutMs: 10000,
  };
}

// Tenant owned SMTP relay used for transactional email. Validation performs a full handshake
// (greeting, EHLO, optional STARTTLS, AUTH when credentials are given, QUIT) without sending mail.
@Injectable()
export class SmtpConnector implements IntegrationConnector {
  readonly provider = IntegrationProvider.SMTP;
  readonly authType: ConnectorAuthType = 'smtp';
  readonly supportedAuthTypes: ConnectorAuthType[] = ['smtp'];
  readonly supportsWebhooks = false;

  async validateCredentials(
    credentials: ConnectorCredentials,
  ): Promise<CredentialValidationResult> {
    if (!credentials.host || !credentials.from) {
      return { ok: false, error: 'host and from are required' };
    }
    const port = Number(credentials.port || 587);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return { ok: false, error: 'port must be between 1 and 65535' };
    }
    const client = new SmtpClient(smtpOptionsFrom(credentials));
    try {
      await client.connect();
      await client.ehlo();
      const upgraded = await client.startTlsIfOffered();
      await client.authenticate();
      await client.quit();
      return {
        ok: true,
        externalAccountId: `${credentials.host}:${port}`,
        details: { startTls: upgraded, capabilities: client.capabilities.slice(0, 10) },
      };
    } catch (error) {
      await client.quit().catch(() => undefined);
      return { ok: false, error: (error as Error).message };
    }
  }

  async sendMail(
    credentials: ConnectorCredentials,
    message: Omit<SmtpMessage, 'from'>,
  ): Promise<void> {
    const client = new SmtpClient(smtpOptionsFrom(credentials));
    try {
      await client.connect();
      await client.ehlo();
      await client.startTlsIfOffered();
      await client.authenticate();
      await client.send({ ...message, from: credentials.from });
    } finally {
      await client.quit();
    }
  }

  verifyWebhook(): boolean {
    return false;
  }

  parseWebhook(): NormalizedIntegrationEvent[] {
    return [];
  }

  async healthCheck(credentials: ConnectorCredentials): Promise<HealthCheckResult> {
    const result = await this.validateCredentials(credentials);
    return { healthy: result.ok, details: result.details, error: result.error };
  }
}
