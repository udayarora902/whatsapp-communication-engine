import { Injectable, Logger } from '@nestjs/common';
import { Integration, IntegrationStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import {
  InvalidStateDomainError,
  NotFoundDomainError,
  ValidationDomainError,
} from '../../common/errors/domain.errors';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { AuditService } from '../audit/audit.service';
import {
  ConnectorConfig,
  ConnectorCredentials,
  IntegrationConnector,
} from './connectors/connector.interface';
import { ConnectorRegistry } from './connectors/connector.registry';
import { CreateIntegrationDto, UpdateIntegrationDto } from './dto/integrations.dto';
import {
  IntegrationCredentialsService,
  PublicIntegration,
} from './integration-credentials.service';
import { IntegrationCredentialsInvalidError } from './integrations.errors';

@Injectable()
export class IntegrationsService {
  private readonly logger = new Logger(IntegrationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: ConnectorRegistry,
    private readonly credentials: IntegrationCredentialsService,
    private readonly audit: AuditService,
  ) {}

  providers() {
    return this.registry.list();
  }

  async list(organizationId: string): Promise<PublicIntegration[]> {
    const rows = await this.prisma.integration.findMany({
      where: { organizationId, deletedAt: null },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return rows.map((row) => this.credentials.toPublic(row, this.registry.get(row.provider)));
  }

  async getEntity(organizationId: string, id: string): Promise<Integration> {
    const row = await this.prisma.integration.findFirst({
      where: { id, organizationId, deletedAt: null },
    });
    if (!row) {
      throw new NotFoundDomainError('Integration', id);
    }
    return row;
  }

  async get(organizationId: string, id: string): Promise<PublicIntegration> {
    const row = await this.getEntity(organizationId, id);
    return this.credentials.toPublic(row, this.registry.get(row.provider));
  }

  async create(
    organizationId: string,
    principal: AuthPrincipal,
    dto: CreateIntegrationDto,
  ): Promise<PublicIntegration> {
    const connector = this.registry.get(dto.provider);
    if (!connector.supportedAuthTypes.includes(dto.authType)) {
      throw new ValidationDomainError(`${dto.provider} does not support authType ${dto.authType}`, {
        supported: connector.supportedAuthTypes,
      });
    }
    if (dto.authType === 'oauth') {
      throw new ValidationDomainError(
        'OAuth integrations are created through the install endpoint',
        {
          installUrl: `/api/v1/integrations/oauth/${dto.provider.toLowerCase()}/install`,
        },
      );
    }
    const submitted = dto.credentials ?? {};
    const config = dto.config ?? {};
    const validation = await connector.validateCredentials(submitted, config);
    const split = this.credentials.splitWebhookSecret(connector, submitted);
    const created = await this.prisma.integration.create({
      data: {
        organizationId,
        provider: dto.provider,
        name: dto.name,
        authType: dto.authType,
        status: validation.ok ? IntegrationStatus.CONNECTED : IntegrationStatus.ERROR,
        credentialsCiphertext: this.credentials.encrypt(split.credentials),
        webhookSecretCiphertext: this.credentials.encryptSecret(split.webhookSecret),
        config: config as Prisma.InputJsonObject,
        externalAccountId: validation.externalAccountId,
        lastHealthAt: new Date(),
        healthDetails: this.healthJson(validation.ok, validation.details, validation.error),
        createdById: principal.userId,
      },
    });
    await this.audit.recordFor(principal, {
      action: 'integration.created',
      resourceType: 'integration',
      resourceId: created.id,
      metadata: { provider: dto.provider, status: created.status },
    });
    return this.credentials.toPublic(created, connector);
  }

  async update(
    organizationId: string,
    principal: AuthPrincipal,
    id: string,
    dto: UpdateIntegrationDto,
  ): Promise<PublicIntegration> {
    const existing = await this.getEntity(organizationId, id);
    const connector = this.registry.get(existing.provider);
    const data: Prisma.IntegrationUpdateInput = { name: dto.name };
    const nextConfig = dto.config
      ? { ...(existing.config as ConnectorConfig), ...dto.config }
      : undefined;
    if (nextConfig) {
      data.config = nextConfig as Prisma.InputJsonObject;
    }
    if (dto.credentials) {
      const validation = await connector.validateCredentials(
        dto.credentials,
        nextConfig ?? (existing.config as ConnectorConfig),
      );
      if (!validation.ok) {
        throw new IntegrationCredentialsInvalidError(
          validation.error ?? 'Credentials were rejected by the provider',
        );
      }
      const split = this.credentials.splitWebhookSecret(connector, dto.credentials);
      data.credentialsCiphertext = this.credentials.encrypt(split.credentials);
      if (split.webhookSecret) {
        data.webhookSecretCiphertext = this.credentials.encryptSecret(split.webhookSecret);
      }
      data.status = IntegrationStatus.CONNECTED;
      data.externalAccountId = validation.externalAccountId ?? existing.externalAccountId;
      data.lastHealthAt = new Date();
      data.healthDetails = this.healthJson(true, validation.details);
    }
    const updated = await this.prisma.integration.update({ where: { id: existing.id }, data });
    await this.audit.recordFor(principal, {
      action: 'integration.updated',
      resourceType: 'integration',
      resourceId: id,
      metadata: { fields: Object.keys(dto) },
    });
    return this.credentials.toPublic(updated, connector);
  }

  async testConnection(organizationId: string, id: string) {
    const existing = await this.getEntity(organizationId, id);
    const connector = this.registry.get(existing.provider);
    const result = await connector.healthCheck(
      this.credentials.forConnector(existing, connector),
      existing.config as ConnectorConfig,
    );
    const status = result.healthy
      ? IntegrationStatus.CONNECTED
      : existing.status === IntegrationStatus.DISCONNECTED
        ? existing.status
        : IntegrationStatus.ERROR;
    await this.prisma.integration.update({
      where: { id: existing.id },
      data: {
        status: existing.status === IntegrationStatus.DISCONNECTED ? undefined : status,
        lastHealthAt: new Date(),
        healthDetails: this.healthJson(result.healthy, result.details, result.error),
      },
    });
    return { healthy: result.healthy, details: result.details ?? {}, error: result.error };
  }

  async disconnect(
    organizationId: string,
    principal: AuthPrincipal,
    id: string,
  ): Promise<PublicIntegration> {
    const existing = await this.getEntity(organizationId, id);
    if (existing.status === IntegrationStatus.DISCONNECTED) {
      throw new InvalidStateDomainError('Integration is already disconnected');
    }
    const connector = this.registry.get(existing.provider);
    await this.safeDisconnect(
      connector,
      this.credentials.forConnector(existing, connector),
      existing.config as ConnectorConfig,
    );
    const updated = await this.prisma.integration.update({
      where: { id: existing.id },
      data: { status: IntegrationStatus.DISCONNECTED, credentialsCiphertext: null },
    });
    await this.audit.recordFor(principal, {
      action: 'integration.disconnected',
      resourceType: 'integration',
      resourceId: id,
    });
    return this.credentials.toPublic(updated, connector);
  }

  async remove(organizationId: string, principal: AuthPrincipal, id: string): Promise<void> {
    const existing = await this.getEntity(organizationId, id);
    const connector = this.registry.get(existing.provider);
    if (existing.status !== IntegrationStatus.DISCONNECTED) {
      await this.safeDisconnect(
        connector,
        this.credentials.forConnector(existing, connector),
        existing.config as ConnectorConfig,
      );
    }
    await this.prisma.integration.update({
      where: { id: existing.id },
      data: {
        deletedAt: new Date(),
        status: IntegrationStatus.DISCONNECTED,
        credentialsCiphertext: null,
      },
    });
    await this.audit.recordFor(principal, {
      action: 'integration.deleted',
      resourceType: 'integration',
      resourceId: id,
    });
  }

  private async safeDisconnect(
    connector: IntegrationConnector,
    credentials: ConnectorCredentials,
    config: ConnectorConfig,
  ) {
    if (!connector.disconnect) {
      return;
    }
    try {
      await connector.disconnect(credentials, config);
    } catch (error) {
      // Revoking remote webhooks is best effort. The local state change is what matters.
      this.logger.warn(
        `Provider disconnect for ${connector.provider} failed: ${(error as Error).message}`,
      );
    }
  }

  healthJson(
    healthy: boolean,
    details?: Record<string, unknown>,
    error?: string,
  ): Prisma.InputJsonObject {
    const merged = {
      healthy,
      checkedAt: new Date().toISOString(),
      ...(details ?? {}),
      ...(error ? { error } : {}),
    };
    return merged as Prisma.InputJsonObject;
  }
}
