import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, PrismaClient } from '@prisma/client';
import { installTenantTransactions, tenantRlsExtension } from './tenant-rls.extension';

export type TransactionClient = Prisma.TransactionClient;

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);
  // The unextended client. Its model operations never carry the tenant setting.
  readonly base: PrismaClient;
  readonly rlsEnabled: boolean;

  constructor(@Optional() config?: ConfigService) {
    super({
      log: process.env.PRISMA_LOG === 'true' ? ['query', 'warn', 'error'] : ['warn', 'error'],
    });
    this.base = this;
    this.rlsEnabled = config?.get<boolean>('security.rlsEnabled') === true;
    if (this.rlsEnabled) {
      // The extended client is created with Object.create over this instance, so it inherits every
      // PrismaService member and keeps the PrismaClient type surface that the codebase injects.
      installTenantTransactions(this);
      return this.$extends(tenantRlsExtension(this)) as unknown as PrismaService;
    }
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
    this.logger.log(
      `Database connection established (row level security ${this.rlsEnabled ? 'on' : 'off'})`,
    );
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }

  async isHealthy(): Promise<boolean> {
    try {
      await this.$queryRaw`SELECT 1`;
      return true;
    } catch {
      return false;
    }
  }

  async runInTransaction<T>(
    fn: (tx: TransactionClient) => Promise<T>,
    options?: {
      maxWait?: number;
      timeout?: number;
      isolationLevel?: Prisma.TransactionIsolationLevel;
    },
  ): Promise<T> {
    return this.$transaction(fn, {
      maxWait: options?.maxWait ?? 5000,
      timeout: options?.timeout ?? 15000,
      isolationLevel: options?.isolationLevel,
    });
  }
}
