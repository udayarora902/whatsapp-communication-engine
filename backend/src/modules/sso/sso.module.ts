import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { UsersModule } from '../users/users.module';
import { DnsTxtResolver } from './connections/dns-txt-resolver';
import { DomainVerificationService } from './connections/domain-verification.service';
import { SsoConnectionsController } from './connections/sso-connections.controller';
import { SsoConnectionsService } from './connections/sso-connections.service';
import { SsoLoginController } from './login/sso-login.controller';
import { SsoProvisioningService } from './login/sso-provisioning.service';
import { SsoSessionService } from './login/sso-session.service';
import { OidcLoginService } from './oidc/oidc-login.service';
import { OidcProviderService } from './oidc/oidc-provider.service';
import { SamlLoginService } from './saml/saml-login.service';
import { SamlLogoutController } from './saml/saml-logout.controller';
import { SamlLogoutService } from './saml/saml-logout.service';
import { SsoCoreModule } from './sso-core.module';
import { SsoUrls } from './sso-urls';

// Enterprise single sign-on: connection administration, OIDC and SAML login flows and just in
// time provisioning. Enforcement on password logins lives in the auth module (SsoPolicyService).
@Module({
  imports: [AuthModule, OrganizationsModule, UsersModule, AuditModule, SsoCoreModule],
  controllers: [SsoConnectionsController, SsoLoginController, SamlLogoutController],
  providers: [
    SsoUrls,
    DnsTxtResolver,
    SsoConnectionsService,
    DomainVerificationService,
    OidcProviderService,
    OidcLoginService,
    SamlLoginService,
    SamlLogoutService,
    SsoProvisioningService,
    SsoSessionService,
  ],
})
export class SsoModule {}
