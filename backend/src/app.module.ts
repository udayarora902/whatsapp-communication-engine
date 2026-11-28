import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
// Evaluated before every other local module: requiring @prisma/client loads .env into process.env,
// which would otherwise shadow .env.test values when NODE_ENV is test.
import { AppConfigModule } from './config/config.module';
import { AuthGuard } from './common/guards/auth.guard';
import { PermissionsGuard } from './common/guards/permissions.guard';
import { EventsModule } from './common/events/events.module';
import { CryptoModule } from './infra/crypto/crypto.module';
import { HttpModule } from './infra/http/http.module';
import { LoggerModule } from './infra/logging/logger.module';
import { ObservabilityModule } from './infra/observability/observability.module';
import { PrismaModule } from './infra/prisma/prisma.module';
import { QueueModule } from './infra/queue/queue.module';
import { RedisModule } from './infra/redis/redis.module';
import { StorageModule } from './infra/storage/storage.module';
import { DOMAIN_MODULES, WORKER_MODULES } from './modules/domain-modules';
import { ApiKeysModule } from './modules/api-keys/api-keys.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { HealthModule } from './modules/health/health.module';
import { IdempotencyModule } from './modules/idempotency/idempotency.module';
import { OrganizationsModule } from './modules/organizations/organizations.module';
import { RbacModule } from './modules/rbac/rbac.module';
import { UsersModule } from './modules/users/users.module';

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
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        throttlers: [
          {
            name: 'default',
            ttl: 60000,
            limit: Number(process.env.THROTTLE_LIMIT_PER_MINUTE ?? 300),
          },
        ],
        skipIf: () => config.get<string>('env') === 'test',
      }),
    }),
    RbacModule,
    AuditModule,
    IdempotencyModule,
    UsersModule,
    OrganizationsModule,
    AuthModule,
    ApiKeysModule,
    HealthModule,
    ...DOMAIN_MODULES,
    // Single process mode for small or free hosting tiers that do not offer background workers.
    // Processors and crons then run inside the API; crons still take distributed locks.
    ...(process.env.EMBED_WORKER === 'true' ? WORKER_MODULES : []),
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
  ],
})
export class AppModule {}
