import { HttpStatus, Injectable } from '@nestjs/common';
import { User } from '@prisma/client';
import { DomainError } from '../../common/errors/domain.errors';
import { AuditService } from '../audit/audit.service';
import { SsoDirectoryService } from '../sso/directory/sso-directory.service';
import { RequestMeta } from './login-protection.service';

export class SsoRequiredError extends DomainError {
  constructor() {
    super(
      'SSO_REQUIRED',
      'Your organization requires single sign-on. Continue with SSO.',
      HttpStatus.FORBIDDEN,
      { startPath: '/api/v1/auth/sso/start' },
    );
  }
}

export interface SsoDiscovery {
  ssoAvailable: boolean;
  enforced: boolean;
  protocol?: 'OIDC' | 'SAML';
}

// Enforcement of SSO for password, Google and registration flows. Platform administrators and
// the break glass users listed on the connection are exempt so an IdP outage cannot lock out the
// people who need to fix it.
@Injectable()
export class SsoPolicyService {
  constructor(
    private readonly directory: SsoDirectoryService,
    private readonly audit: AuditService,
  ) {}

  async discover(email: string): Promise<SsoDiscovery> {
    const found = await this.directory.findForEmail(email);
    if (!found) {
      return { ssoAvailable: false, enforced: false };
    }
    return {
      ssoAvailable: true,
      enforced: found.connection.enforced,
      protocol: found.connection.protocol,
    };
  }

  async assertNonSsoLoginAllowed(
    email: string,
    user: Pick<User, 'id' | 'isPlatformAdmin'> | null,
    method: string,
    meta: RequestMeta,
  ): Promise<void> {
    const found = await this.directory.findForEmail(email);
    if (!found || !found.connection.enforced || user?.isPlatformAdmin) {
      return;
    }
    const organizationId = found.connection.organizationId;
    if (user && found.config.breakGlassUserIds.includes(user.id)) {
      await this.audit.record({
        organizationId,
        actorUserId: user.id,
        action: 'auth.sso_break_glass_login',
        resourceType: 'sso_connection',
        resourceId: found.connection.id,
        metadata: { method },
        ...meta,
      });
      return;
    }
    await this.audit.record({
      organizationId,
      actorUserId: user?.id,
      action: 'auth.login_blocked_sso_required',
      resourceType: 'sso_connection',
      resourceId: found.connection.id,
      metadata: { method },
      ...meta,
    });
    throw new SsoRequiredError();
  }
}
