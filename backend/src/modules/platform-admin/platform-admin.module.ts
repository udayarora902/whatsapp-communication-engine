import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AdminOrganizationsService } from './admin-organizations.service';
import { AdminUsersService } from './admin-users.service';
import { PlatformAdminController } from './platform-admin.controller';

// Operator tooling across tenants. Every route is PlatformAdminOnly and audited.
@Module({
  imports: [AuthModule],
  controllers: [PlatformAdminController],
  providers: [AdminOrganizationsService, AdminUsersService],
})
export class PlatformAdminModule {}
