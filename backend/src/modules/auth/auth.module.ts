import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { TenancyModule } from '../../infra/tenancy/tenancy.module';
import { AuditModule } from '../audit/audit.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { OrganizationsModule } from '../organizations/organizations.module';
import { SsoCoreModule } from '../sso/sso-core.module';
import { UsersModule } from '../users/users.module';
import { AccountService } from './account.service';
import { AgencyAccessAuditor } from './agency-access-auditor.service';
import { AgencyAccessService } from './agency-access.service';
import { ApiKeyAuthService } from './api-key-auth.service';
import { AuthEmailsService } from './auth-emails.service';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { GoogleAuthService } from './google-auth.service';
import { LoginProtectionService } from './login-protection.service';
import { MfaController } from './mfa/mfa.controller';
import { MfaService } from './mfa/mfa.service';
import { StepUpService } from './mfa/step-up.service';
import { PlatformAdminGate } from './platform-admin-gate.service';
import { PrincipalService } from './principal.service';
import { SessionsController } from './sessions.controller';
import { SessionsService } from './sessions.service';
import { SsoPolicyService } from './sso-policy.service';
import { TokenService } from './token.service';
import { UserSecurityStateService } from './user-security-state.service';
import { VerificationTokensService } from './verification-tokens.service';

@Module({
  imports: [
    JwtModule.register({}),
    UsersModule,
    OrganizationsModule,
    AuditModule,
    NotificationsModule,
    TenancyModule,
    SsoCoreModule,
  ],
  controllers: [AuthController, MfaController, SessionsController],
  providers: [
    AuthService,
    AccountService,
    AuthEmailsService,
    TokenService,
    PrincipalService,
    ApiKeyAuthService,
    GoogleAuthService,
    LoginProtectionService,
    MfaService,
    SessionsService,
    UserSecurityStateService,
    VerificationTokensService,
    AgencyAccessService,
    AgencyAccessAuditor,
    StepUpService,
    PlatformAdminGate,
    SsoPolicyService,
  ],
  exports: [
    AuthService,
    TokenService,
    PrincipalService,
    ApiKeyAuthService,
    UserSecurityStateService,
    AgencyAccessService,
    AgencyAccessAuditor,
    PlatformAdminGate,
    SsoPolicyService,
  ],
})
export class AuthModule {}
