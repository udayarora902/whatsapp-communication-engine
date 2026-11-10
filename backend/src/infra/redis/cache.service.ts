import { Injectable } from '@nestjs/common';
import { RedisService } from './redis.service';

@Injectable()
export class CacheService {
  constructor(private readonly redis: RedisService) {}

  async remember<T>(key: string, ttlSeconds: number, loader: () => Promise<T>): Promise<T> {
    const fullKey = this.redis.key('cache', key);
    const cached = await this.redis.getJson<T>(fullKey);
    if (cached !== null) {
      return cached;
    }
    const value = await loader();
    await this.redis.setJson(fullKey, value, ttlSeconds);
    return value;
  }

  async forget(key: string): Promise<void> {
    await this.redis.del(this.redis.key('cache', key));
  }

  async forgetPrefix(prefix: string): Promise<number> {
    return this.redis.deleteByPattern(`${this.redis.key('cache', prefix)}*`);
  }
}
