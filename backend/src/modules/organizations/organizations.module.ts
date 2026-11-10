import { forwardRef, Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BillingModule } from '../billing/billing.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { MembersController } from './members.controller';
import { MembersService } from './members.service';
import { OrganizationsController } from './organizations.controller';
import { OrganizationsService } from './organizations.service';
import { RolesController } from './roles.controller';
import { RolesService } from './roles.service';

@Module({
  imports: [forwardRef(() => AuthModule), BillingModule, NotificationsModule],
  controllers: [OrganizationsController, MembersController, RolesController],
  providers: [OrganizationsService, MembersService, RolesService],
  exports: [OrganizationsService, MembersService, RolesService],
})
export class OrganizationsModule {}
