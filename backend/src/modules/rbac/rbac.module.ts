import { Global, Module } from '@nestjs/common';
import { AuthorizationService } from './authorization.service';
import { SystemRolesSync } from './system-roles.sync';

@Global()
@Module({
  providers: [AuthorizationService, SystemRolesSync],
  exports: [AuthorizationService],
})
export class RbacModule {}
