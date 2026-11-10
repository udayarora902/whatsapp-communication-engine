import { Injectable } from '@nestjs/common';
import { RedisService } from '../../../infra/redis/redis.service';

export const AI_REPLY_INTERVAL_MS = 5000;

export type RateLimitDecision = { ok: true } | { ok: false; retryAfterMs: number };

// At most one AI reply per conversation per interval. This breaks reply loops with other bots
// or auto responders; legitimate follow ups are delayed rather than dropped by the processor.
@Injectable()
export class ConversationRateLimiter {
  constructor(private readonly redis: RedisService) {}

  private key(organizationId: string, conversationId: string): string {
    return this.redis.key('ai-reply', organizationId, conversationId);
  }

  async tryAcquire(organizationId: string, conversationId: string): Promise<RateLimitDecision> {
    const key = this.key(organizationId, conversationId);
    const set = await this.redis.client.set(key, '1', 'PX', AI_REPLY_INTERVAL_MS, 'NX');
    if (set === 'OK') {
      return { ok: true };
    }
    const ttl = await this.redis.client.pttl(key);
    return { ok: false, retryAfterMs: ttl > 0 ? ttl : AI_REPLY_INTERVAL_MS };
  }

  // Called when a run fails before replying, so the retry is not held back by its own slot.
  async release(organizationId: string, conversationId: string): Promise<void> {
    await this.redis.del(this.key(organizationId, conversationId));
  }
}
