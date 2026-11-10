import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { CacheService } from '../../infra/redis/cache.service';
import { RedisService } from '../../infra/redis/redis.service';

export interface UserSecuritySnapshot {
  isPlatformAdmin: boolean;
  passwordChangedAtMs: number | null;
  mfaEnabled: boolean;
}

const SNAPSHOT_TTL_SECONDS = 60;

// The per request user facts the auth path needs, cached briefly. Every code path that changes
// one of these facts calls invalidate so the cache never extends a revoked credential.
@Injectable()
export class UserSecurityStateService {
  private readonly accessTtlSeconds: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
    private readonly redis: RedisService,
    config: ConfigService,
  ) {
    this.accessTtlSeconds = config.get<number>('auth.accessTtlSeconds') ?? 900;
  }

  get(userId: string): Promise<UserSecuritySnapshot | null> {
    return this.cache.remember(`user-security:${userId}`, SNAPSHOT_TTL_SECONDS, async () => {
      const user = await this.prisma.user.findFirst({
        where: { id: userId, isActive: true, deletedAt: null },
        select: { isPlatformAdmin: true, passwordChangedAt: true, mfaEnabledAt: true },
      });
      if (!user) {
        return null;
      }
      return {
        isPlatformAdmin: user.isPlatformAdmin,
        passwordChangedAtMs: user.passwordChangedAt ? user.passwordChangedAt.getTime() : null,
        mfaEnabled: Boolean(user.mfaEnabledAt),
      };
    });
  }

  async invalidate(userId: string): Promise<void> {
    await this.cache.forget(`user-security:${userId}`);
  }

  // Access tokens carry their refresh family id. Marking a family revoked for one access token
  // lifetime cuts off tokens that were issued before a session was revoked.
  async markFamiliesRevoked(familyIds: string[]): Promise<void> {
    if (familyIds.length === 0) {
      return;
    }
    const pipeline = this.redis.client.pipeline();
    for (const familyId of familyIds) {
      pipeline.set(this.familyKey(familyId), '1', 'EX', this.accessTtlSeconds);
    }
    await pipeline.exec();
  }

  async isFamilyRevoked(familyId: string): Promise<boolean> {
    return (await this.redis.client.exists(this.familyKey(familyId))) === 1;
  }

  private familyKey(familyId: string): string {
    return this.redis.key('auth', 'revoked-family', familyId);
  }
}
