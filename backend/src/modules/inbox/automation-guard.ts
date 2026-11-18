import { Injectable } from '@nestjs/common';
import { RedisService } from '../../infra/redis/redis.service';

const MINUTE_MS = 60_000;

// The window an instant falls in for a cooldown of the given length. Used in idempotency keys so
// two processes that handle the same event in the same window produce the same key.
export function cooldownBucket(now: Date, cooldownMinutes: number): number {
  const size = Math.max(1, Math.round(cooldownMinutes)) * MINUTE_MS;
  return Math.floor(now.getTime() / size);
}

export function cooldownSeconds(cooldownMinutes: number): number {
  return Math.max(1, Math.round(cooldownMinutes * 60));
}

// Automations run in both the API and worker processes, so every send is claimed with SET NX first.
// Only the caller that wins the claim acts; a claim is released when the send fails so a retry of
// the same event can try again.
@Injectable()
export class AutomationGuardService {
  constructor(private readonly redis: RedisService) {}

  key(...parts: string[]): string {
    return this.redis.key('inbox', 'auto', ...parts);
  }

  async claim(key: string, ttlSeconds: number): Promise<boolean> {
    const result = await this.redis.client.set(key, '1', 'EX', Math.max(1, ttlSeconds), 'NX');
    return result === 'OK';
  }

  async release(key: string): Promise<void> {
    await this.redis.del(key);
  }

  async isClaimed(key: string): Promise<boolean> {
    return (await this.redis.client.exists(key)) === 1;
  }
}
