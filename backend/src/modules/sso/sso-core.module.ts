import { Module } from '@nestjs/common';
import { SsoDirectoryService } from './directory/sso-directory.service';

// Connection lookups shared by the auth module (SSO enforcement on password login) and the SSO
// module (login flows and administration), kept separate so neither imports the other.
@Module({
  providers: [SsoDirectoryService],
  exports: [SsoDirectoryService],
})
export class SsoCoreModule {}
