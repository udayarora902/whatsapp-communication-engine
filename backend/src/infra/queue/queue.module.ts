import { BullModule } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ALL_QUEUES } from './queue-names';
import { defaultJobOptions } from './job-options';

@Global()
@Module({
  imports: [
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const url = new URL(config.getOrThrow<string>('redis.url'));
        return {
          connection: {
            host: url.hostname,
            port: Number(url.port || 6379),
            password: url.password || undefined,
            username: url.username || undefined,
            db: url.pathname ? Number(url.pathname.replace('/', '') || 0) : 0,
            maxRetriesPerRequest: null,
          },
          prefix: `${config.get<string>('redis.keyPrefix') ?? 'wce'}:bull`,
          defaultJobOptions,
        };
      },
    }),
    ...ALL_QUEUES.map((name) => BullModule.registerQueue({ name })),
  ],
  exports: [BullModule],
})
export class QueueModule {}
