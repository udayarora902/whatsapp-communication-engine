import { Injectable } from '@nestjs/common';
import { RedisService } from '../../infra/redis/redis.service';

export const DEFAULT_THROTTLE_PER_SECOND = 20;

export interface RateLimitDecision {
  allowed: boolean;
  retryAfterMs: number;
  remaining: number;
}

export interface TokenBucketState {
  tokens: number;
  updatedAt: number;
}

// Pure token bucket step shared by the Lua script below and the unit tests. Capacity equals the
// per second rate so a channel can burst one second worth of messages and then settles at rate.
export function tokenBucketStep(
  state: TokenBucketState | null,
  nowMs: number,
  ratePerSecond: number,
  capacity: number = ratePerSecond,
): { state: TokenBucketState; decision: RateLimitDecision } {
  const previous = state ?? { tokens: capacity, updatedAt: nowMs };
  const elapsed = Math.max(0, nowMs - previous.updatedAt);
  const tokens = Math.min(capacity, previous.tokens + (elapsed * ratePerSecond) / 1000);
  if (tokens >= 1) {
    const next = { tokens: tokens - 1, updatedAt: nowMs };
    return {
      state: next,
      decision: { allowed: true, retryAfterMs: 0, remaining: Math.floor(next.tokens) },
    };
  }
  const retryAfterMs = Math.ceil(((1 - tokens) * 1000) / ratePerSecond);
  return {
    state: { tokens, updatedAt: nowMs },
    decision: { allowed: false, retryAfterMs, remaining: 0 },
  };
}

const TOKEN_BUCKET_SCRIPT = `
local key = KEYS[1]
local rate = tonumber(ARGV[1])
local capacity = tonumber(ARGV[2])
local now = tonumber(ARGV[3])
local data = redis.call('HMGET', key, 'tokens', 'ts')
local tokens = tonumber(data[1])
local ts = tonumber(data[2])
if tokens == nil or ts == nil then
  tokens = capacity
  ts = now
end
local elapsed = now - ts
if elapsed < 0 then elapsed = 0 end
tokens = math.min(capacity, tokens + elapsed * rate / 1000)
local allowed = 0
local wait = 0
if tokens >= 1 then
  tokens = tokens - 1
  allowed = 1
else
  wait = math.ceil((1 - tokens) * 1000 / rate)
end
redis.call('HSET', key, 'tokens', tokens, 'ts', now)
redis.call('PEXPIRE', key, math.ceil(capacity * 1000 / rate) + 2000)
return {allowed, wait, math.floor(tokens)}
`;

@Injectable()
export class ChannelRateLimiterService {
  constructor(private readonly redis: RedisService) {}

  async tryAcquire(
    channelId: string,
    ratePerSecond: number,
    now = Date.now(),
  ): Promise<RateLimitDecision> {
    const rate =
      Number.isFinite(ratePerSecond) && ratePerSecond > 0
        ? ratePerSecond
        : DEFAULT_THROTTLE_PER_SECOND;
    const key = this.redis.key('ratelimit', 'channel', channelId);
    const result = (await this.redis.client.eval(
      TOKEN_BUCKET_SCRIPT,
      1,
      key,
      String(rate),
      String(rate),
      String(now),
    )) as [number, number, number];
    return {
      allowed: Number(result[0]) === 1,
      retryAfterMs: Number(result[1]) || 0,
      remaining: Number(result[2]) || 0,
    };
  }

  async reset(channelId: string): Promise<void> {
    await this.redis.del(this.redis.key('ratelimit', 'channel', channelId));
  }
}
