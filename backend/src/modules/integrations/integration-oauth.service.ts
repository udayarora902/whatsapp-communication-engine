import { Injectable, Logger } from '@nestjs/common';
import { Integration, IntegrationStatus, Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { RedisService } from '../../infra/redis/redis.service';
import { ValidationDomainError } from '../../common/errors/domain.errors';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { AuditService } from '../audit/audit.service';
import { ConnectorRegistry } from './connectors/connector.registry';
import {
  IntegrationCredentialsService,
  PublicIntegration,
} from './integration-credentials.service';
import { OAuthStateInvalidError } from './integrations.errors';

interface OAuthState {
  organizationId: string;
  userId?: string;
  provider: string;
  params: Record<string, string>;
}

const STATE_TTL_SECONDS = 600;

@Injectable()
export class IntegrationOAuthService {
  private readonly logger = new Logger(IntegrationOAuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly registry: ConnectorRegistry,
    private readonly credentials: IntegrationCredentialsService,
    private readonly audit: AuditService,
  ) {}

  async installUrl(
    organizationId: string,
    principal: AuthPrincipal,
    providerSlug: string,
    params: Record<string, string>,
  ): Promise<{ url: string; state: string; expiresInSeconds: number }> {
    const provider = this.registry.resolveProvider(providerSlug);
    const connector = this.registry.get(provider);
    if (!connector.getInstallUrl || !connector.completeOAuth) {
      throw new ValidationDomainError(`${provider} does not use OAuth`);
    }
    const state = randomBytes(24).toString('base64url');
    const url = connector.getInstallUrl(state, params);
    const record: OAuthState = { organizationId, userId: principal.userId, provider, params };
    await this.redis.setJson(this.stateKey(state), record, STATE_TTL_SECONDS);
    return { url, state, expiresInSeconds: STATE_TTL_SECONDS };
  }

  // The state token is single use: it is deleted before the code exchange so a replayed callback
  // cannot create a second integration.
  async complete(providerSlug: string, query: Record<string, string>): Promise<PublicIntegration> {
    const provider = this.registry.resolveProvider(providerSlug);
    const connector = this.registry.get(provider);
    if (!connector.completeOAuth) {
      throw new ValidationDomainError(`${provider} does not use OAuth`);
    }
    const key = this.stateKey(query.state ?? '');
    const state = await this.redis.getJson<OAuthState>(key);
    if (!state || state.provider !== provider) {
      throw new OAuthStateInvalidError();
    }
    await this.redis.del(key);
    const result = await connector.completeOAuth({ code: query.code, state: query.state, query });
    const existing = await this.prisma.integration.findFirst({
      where: {
        organizationId: state.organizationId,
        provider,
        externalAccountId: result.externalAccountId,
      },
    });
    const data = {
      name: existing?.name ?? `${provider.toLowerCase()} ${result.externalAccountId}`,
      authType: 'oauth',
      status: IntegrationStatus.CONNECTED,
      credentialsCiphertext: this.credentials.encrypt(result.credentials),
      webhookSecretCiphertext: this.credentials.encryptSecret(result.webhookSecret),
      config: {
        ...((existing?.config as Record<string, unknown>) ?? {}),
        ...(result.config ?? {}),
      } as Prisma.InputJsonObject,
      externalAccountId: result.externalAccountId,
      lastHealthAt: new Date(),
      healthDetails: { healthy: true, checkedAt: new Date().toISOString() },
      deletedAt: null,
    };
    const integration: Integration = existing
      ? await this.prisma.integration.update({ where: { id: existing.id }, data })
      : await this.prisma.integration.create({
          data: {
            ...data,
            organizationId: state.organizationId,
            provider,
            createdById: state.userId,
          },
        });
    await this.registerWebhooks(integration, connector);
    await this.audit.record({
      organizationId: state.organizationId,
      actorUserId: state.userId,
      action: existing ? 'integration.reconnected' : 'integration.created',
      resourceType: 'integration',
      resourceId: integration.id,
      metadata: { provider, via: 'oauth' },
    });
    return this.credentials.toPublic(integration, connector);
  }

  private async registerWebhooks(
    integration: Integration,
    connector: ReturnType<ConnectorRegistry['get']>,
  ) {
    if (!connector.setupWebhooks) {
      return;
    }
    const url = this.credentials.webhookUrl(integration, connector.supportsWebhooks);
    if (!url) {
      return;
    }
    try {
      await connector.setupWebhooks(this.credentials.forConnector(integration, connector), url);
    } catch (error) {
      this.logger.warn(
        `Webhook registration failed for integration ${integration.id}: ${(error as Error).message}`,
      );
      await this.prisma.integration.update({
        where: { id: integration.id },
        data: {
          status: IntegrationStatus.ERROR,
          healthDetails: {
            healthy: false,
            checkedAt: new Date().toISOString(),
            error: 'Webhook registration failed',
          },
        },
      });
    }
  }

  private stateKey(state: string): string {
    return this.redis.key('integrations', 'oauth', 'state', state);
  }
}
