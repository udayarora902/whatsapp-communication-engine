import { Global, Module } from '@nestjs/common';
import { CacheService } from './cache.service';
import { DistributedLockService } from './distributed-lock.service';
import { RedisService } from './redis.service';

@Global()
@Module({
  providers: [RedisService, DistributedLockService, CacheService],
  exports: [RedisService, DistributedLockService, CacheService],
})
export class RedisModule {}
