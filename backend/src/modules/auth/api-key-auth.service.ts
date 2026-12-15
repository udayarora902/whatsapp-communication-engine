import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ActorType } from '@prisma/client';
import { HashingService } from '../../infra/crypto/hashing.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { RedisService } from '../../infra/redis/redis.service';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { DomainError, RateLimitedDomainError } from '../../common/errors/domain.errors';
import { isIpAllowed } from '../api-keys/ip-allowlist';
import { AuditService } from '../audit/audit.service';

export const API_KEY_PREFIX = 'wce_live_';

export interface ApiKeyRequestMeta {
  ipAddress?: string;
  userAgent?: string;
}

@Injectable()
export class ApiKeyAuthService {
  private readonly logger = new Logger(ApiKeyAuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly hashing: HashingService,
    private readonly redis: RedisService,
    private readonly audit: AuditService,
  ) {}

  async authenticate(rawKey: string, meta: ApiKeyRequestMeta = {}): Promise<AuthPrincipal | null> {
    if (!rawKey.startsWith(API_KEY_PREFIX)) {
      return null;
    }
    const keyHash = this.hashing.sha256(rawKey);
    const apiKey = await this.prisma.apiKey.findUnique({
      where: { keyHash },
      include: { organization: { select: { isActive: true } } },
    });
    if (!apiKey || apiKey.revokedAt || !apiKey.organization.isActive) {
      return null;
    }
    if (apiKey.expiresAt && apiKey.expiresAt < new Date()) {
      return null;
    }
    if (!isIpAllowed(meta.ipAddress, apiKey.allowedIps)) {
      await this.recordIpDenied(apiKey.id, apiKey.organizationId, meta);
      throw new DomainError(
        'IP_NOT_ALLOWED',
        'This API key cannot be used from your IP address',
        HttpStatus.FORBIDDEN,
      );
    }
    await this.enforceRateLimit(apiKey.id, apiKey.rateLimitPerMinute);
    void this.prisma.apiKey
      .update({ where: { id: apiKey.id }, data: { lastUsedAt: new Date() } })
      .catch(() => undefined);
    return {
      actorType: ActorType.API_KEY,
      apiKeyId: apiKey.id,
      organizationId: apiKey.organizationId,
      permissions: apiKey.scopes,
      isPlatformAdmin: false,
    };
  }

  // Denials are audited at most once a minute per key and address so a misconfigured client
  // cannot flood the audit log.
  private async recordIpDenied(
    apiKeyId: string,
    organizationId: string,
    meta: ApiKeyRequestMeta,
  ): Promise<void> {
    const ip = meta.ipAddress ?? 'unknown';
    const throttleKey = this.redis.key('audit-throttle', 'apikey-ip', apiKeyId, ip);
    const first = await this.redis.client.set(throttleKey, '1', 'EX', 60, 'NX');
    this.logger.warn(`API key ${apiKeyId} rejected from a non allowlisted address`);
    if (first !== 'OK') {
      return;
    }
    await this.audit.record({
      organizationId,
      actorType: ActorType.API_KEY,
      actorId: apiKeyId,
      action: 'api_key.ip_denied',
      resourceType: 'api_key',
      resourceId: apiKeyId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
  }

  private async enforceRateLimit(apiKeyId: string, limitPerMinute: number): Promise<void> {
    const window = Math.floor(Date.now() / 60000);
    const key = this.redis.key('ratelimit', 'apikey', apiKeyId, String(window));
    const count = await this.redis.client.incr(key);
    if (count === 1) {
      await this.redis.client.expire(key, 90);
    }
    if (count > limitPerMinute) {
      throw new RateLimitedDomainError('API key rate limit exceeded');
    }
  }
}
