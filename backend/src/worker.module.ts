import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
// Evaluated before every other local module: requiring @prisma/client loads .env into process.env,
// which would otherwise shadow .env.test values when NODE_ENV is test.
import { AppConfigModule } from './config/config.module';
import { EventsModule } from './common/events/events.module';
import { CryptoModule } from './infra/crypto/crypto.module';
import { HttpModule } from './infra/http/http.module';
import { LoggerModule } from './infra/logging/logger.module';
import { ObservabilityModule } from './infra/observability/observability.module';
import { PrismaModule } from './infra/prisma/prisma.module';
import { QueueModule } from './infra/queue/queue.module';
import { RedisModule } from './infra/redis/redis.module';
import { StorageModule } from './infra/storage/storage.module';
import { WORKER_MODULES } from './modules/domain-modules';
import { AuditModule } from './modules/audit/audit.module';
import { RbacModule } from './modules/rbac/rbac.module';

@Module({
  imports: [
    AppConfigModule,
    LoggerModule,
    ObservabilityModule,
    PrismaModule,
    RedisModule,
    QueueModule,
    CryptoModule,
    StorageModule,
    HttpModule,
    EventsModule,
    ScheduleModule.forRoot(),
    RbacModule,
    AuditModule,
    ...WORKER_MODULES,
  ],
})
export class WorkerModule {}
