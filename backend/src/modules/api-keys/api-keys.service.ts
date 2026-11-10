import { HttpStatus, Injectable } from '@nestjs/common';
import { ApiKey } from '@prisma/client';
import { HashingService } from '../../infra/crypto/hashing.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { DomainError, NotFoundDomainError } from '../../common/errors/domain.errors';
import { API_KEY_PREFIX } from '../auth/api-key-auth.service';
import { API_KEY_SCOPES } from '../rbac/permissions.catalog';

export interface CreateApiKeyInput {
  name: string;
  scopes: string[];
  expiresAt?: Date;
  rateLimitPerMinute?: number;
  allowedIps?: string[];
}

export interface UpdateApiKeyInput {
  name?: string;
  scopes?: string[];
  rateLimitPerMinute?: number;
  allowedIps?: string[];
}

const PUBLIC_SELECT = {
  id: true,
  name: true,
  prefix: true,
  scopes: true,
  rateLimitPerMinute: true,
  allowedIps: true,
  lastUsedAt: true,
  expiresAt: true,
  revokedAt: true,
  createdAt: true,
} as const;

@Injectable()
export class ApiKeysService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly hashing: HashingService,
  ) {}

  list(organizationId: string) {
    return this.prisma.apiKey.findMany({
      where: { organizationId },
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: PUBLIC_SELECT,
    });
  }

  async create(organizationId: string, createdById: string | undefined, input: CreateApiKeyInput) {
    this.assertScopes(input.scopes);
    const secret = this.newSecret();
    const apiKey = await this.prisma.apiKey.create({
      data: {
        organizationId,
        name: input.name,
        prefix: secret.slice(0, API_KEY_PREFIX.length + 8),
        keyHash: this.hashing.sha256(secret),
        scopes: input.scopes,
        expiresAt: input.expiresAt,
        rateLimitPerMinute: input.rateLimitPerMinute ?? 600,
        allowedIps: this.normalizeIps(input.allowedIps),
        createdById,
      },
      select: PUBLIC_SELECT,
    });
    return { apiKey, secret };
  }

  async update(organizationId: string, apiKeyId: string, input: UpdateApiKeyInput) {
    const key = await this.requireActive(organizationId, apiKeyId);
    if (input.scopes) {
      this.assertScopes(input.scopes);
    }
    return this.prisma.apiKey.update({
      where: { id: key.id },
      data: {
        name: input.name,
        scopes: input.scopes,
        rateLimitPerMinute: input.rateLimitPerMinute,
        allowedIps: input.allowedIps ? this.normalizeIps(input.allowedIps) : undefined,
      },
      select: PUBLIC_SELECT,
    });
  }

  // Issues a new secret with the same configuration and revokes the old key in one transaction, so
  // there is never a moment with zero or two valid keys for the same integration.
  async rotate(organizationId: string, apiKeyId: string, rotatedById: string | undefined) {
    const old = await this.requireActive(organizationId, apiKeyId);
    const secret = this.newSecret();
    const apiKey = await this.prisma.runInTransaction(async (tx) => {
      const revoked = await tx.apiKey.updateMany({
        where: { id: old.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (revoked.count === 0) {
        throw new NotFoundDomainError('API key', apiKeyId);
      }
      return tx.apiKey.create({
        data: {
          organizationId,
          name: old.name,
          prefix: secret.slice(0, API_KEY_PREFIX.length + 8),
          keyHash: this.hashing.sha256(secret),
          scopes: old.scopes,
          expiresAt: old.expiresAt,
          rateLimitPerMinute: old.rateLimitPerMinute,
          allowedIps: old.allowedIps,
          createdById: rotatedById ?? old.createdById,
        },
        select: PUBLIC_SELECT,
      });
    });
    return { apiKey, secret, replacedApiKeyId: old.id };
  }

  async revoke(organizationId: string, apiKeyId: string): Promise<ApiKey> {
    const key = await this.prisma.apiKey.findFirst({ where: { id: apiKeyId, organizationId } });
    if (!key) {
      throw new NotFoundDomainError('API key', apiKeyId);
    }
    return this.prisma.apiKey.update({ where: { id: apiKeyId }, data: { revokedAt: new Date() } });
  }

  private async requireActive(organizationId: string, apiKeyId: string): Promise<ApiKey> {
    const key = await this.prisma.apiKey.findFirst({
      where: { id: apiKeyId, organizationId, revokedAt: null },
    });
    if (!key) {
      throw new NotFoundDomainError('API key', apiKeyId);
    }
    return key;
  }

  private assertScopes(scopes: string[]): void {
    const invalid = scopes.filter((s) => !API_KEY_SCOPES.includes(s as never));
    if (invalid.length > 0) {
      throw new DomainError(
        'INVALID_SCOPE',
        `Scopes not allowed for API keys: ${invalid.join(', ')}`,
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  private normalizeIps(ips: string[] | undefined): string[] {
    return [...new Set((ips ?? []).map((ip) => ip.trim()))];
  }

  private newSecret(): string {
    return `${API_KEY_PREFIX}${this.hashing.randomToken(32)}`;
  }
}
