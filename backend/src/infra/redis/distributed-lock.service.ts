import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { RedisService } from './redis.service';

const RELEASE_SCRIPT = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
end
return 0`;

export interface LockHandle {
  key: string;
  token: string;
  release: () => Promise<boolean>;
}

@Injectable()
export class DistributedLockService {
  constructor(private readonly redis: RedisService) {}

  async acquire(name: string, ttlMs = 30000): Promise<LockHandle | null> {
    const key = this.redis.key('lock', name);
    const token = randomUUID();
    const result = await this.redis.client.set(key, token, 'PX', ttlMs, 'NX');
    if (result !== 'OK') {
      return null;
    }
    return {
      key,
      token,
      release: async () => {
        const released = await this.redis.client.eval(RELEASE_SCRIPT, 1, key, token);
        return released === 1;
      },
    };
  }

  async withLock<T>(
    name: string,
    fn: () => Promise<T>,
    options: { ttlMs?: number; waitMs?: number; retryMs?: number } = {},
  ): Promise<T> {
    const deadline = Date.now() + (options.waitMs ?? 0);
    let handle = await this.acquire(name, options.ttlMs);
    while (!handle && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, options.retryMs ?? 100));
      handle = await this.acquire(name, options.ttlMs);
    }
    if (!handle) {
      throw new LockUnavailableError(name);
    }
    try {
      return await fn();
    } finally {
      await handle.release();
    }
  }
}

export class LockUnavailableError extends Error {
  constructor(name: string) {
    super(`Lock unavailable: ${name}`);
    this.name = 'LockUnavailableError';
  }
}
