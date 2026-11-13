import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { DistributedLockService } from '../../infra/redis/distributed-lock.service';
import { SYSTEM_ROLES } from './system-roles';

// System role permissions are copied into each organization's roles table at creation time.
// When the catalog gains permissions, existing organizations must receive them too, so every
// boot rewrites system roles to match the code. Custom roles are never touched.
@Injectable()
export class SystemRolesSync implements OnApplicationBootstrap {
  private readonly logger = new Logger(SystemRolesSync.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly locks: DistributedLockService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const lock = await this.locks.acquire('rbac:system-roles-sync', 60000);
    if (!lock) {
      return;
    }
    try {
      let updated = 0;
      for (const role of SYSTEM_ROLES) {
        const result = await this.prisma.role.updateMany({
          where: { key: role.key, isSystem: true, NOT: { permissions: { equals: role.permissions } } },
          data: { permissions: role.permissions, name: role.name, description: role.description },
        });
        updated += result.count;
      }
      if (updated > 0) {
        this.logger.log(`Synchronized ${updated} system roles with the permission catalog`);
      }
    } catch (error) {
      this.logger.error(`System role sync failed: ${(error as Error).message}`);
    } finally {
      await lock.release();
    }
  }
}
