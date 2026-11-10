import { Injectable } from '@nestjs/common';
import { RedisService } from '../../infra/redis/redis.service';

export function currentMinute(now = Date.now()): number {
  return Math.floor(now / 60000);
}

// Per organization, per minute request counters for API key traffic. The pending set lists the
// buckets that still need to be flushed into the usage ledger.
@Injectable()
export class ApiUsageCounter {
  constructor(private readonly redis: RedisService) {}

  bucketKey(organizationId: string, minute: number): string {
    return this.redis.key('apiusage', organizationId, String(minute));
  }

  pendingKey(): string {
    return this.redis.key('apiusage', 'pending');
  }

  async increment(organizationId: string, now = Date.now()): Promise<void> {
    const minute = currentMinute(now);
    await this.redis.client
      .multi()
      .incr(this.bucketKey(organizationId, minute))
      .expire(this.bucketKey(organizationId, minute), 24 * 3600)
      .sadd(this.pendingKey(), `${organizationId}|${minute}`)
      .exec();
  }

  // Reads the same counter ApiKeyAuthService increments for rate limiting.
  async rateLimitUsed(apiKeyId: string, now = Date.now()): Promise<number> {
    const raw = await this.redis.client.get(
      this.redis.key('ratelimit', 'apikey', apiKeyId, String(currentMinute(now))),
    );
    return raw ? Number(raw) : 0;
  }

  async pending(): Promise<Array<{ organizationId: string; minute: number }>> {
    const members = await this.redis.client.smembers(this.pendingKey());
    return members.map((member) => {
      const [organizationId, minute] = member.split('|');
      return { organizationId, minute: Number(minute) };
    });
  }

  async read(organizationId: string, minute: number): Promise<number> {
    const raw = await this.redis.client.get(this.bucketKey(organizationId, minute));
    return raw ? Number(raw) : 0;
  }

  async clear(organizationId: string, minute: number): Promise<void> {
    await this.redis.client
      .multi()
      .del(this.bucketKey(organizationId, minute))
      .srem(this.pendingKey(), `${organizationId}|${minute}`)
      .exec();
  }
}
