import { CanActivate, ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request } from 'express';
import { validate as isUuid } from 'uuid';
import { ALLOW_API_KEY, SKIP_ORG_KEY } from '../decorators/permissions.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { DomainError } from '../errors/domain.errors';
import { AgencyAccessAuditor } from '../../modules/auth/agency-access-auditor.service';
import { ApiKeyAuthService } from '../../modules/auth/api-key-auth.service';
import { PlatformAdminGate } from '../../modules/auth/platform-admin-gate.service';
import { PrincipalFailure, PrincipalService } from '../../modules/auth/principal.service';
import { TokenService } from '../../modules/auth/token.service';

export const ORG_HEADER = 'x-organization-id';

const FAILURES: Record<PrincipalFailure, { code: string; message: string; status: HttpStatus }> = {
  USER_UNAVAILABLE: {
    code: 'UNAUTHORIZED',
    message: 'User account is not available',
    status: HttpStatus.UNAUTHORIZED,
  },
  NOT_MEMBER: {
    code: 'FORBIDDEN',
    message: 'You are not a member of this organization',
    status: HttpStatus.FORBIDDEN,
  },
  MFA_REQUIRED: {
    code: 'MFA_REQUIRED',
    message: 'This organization requires multi-factor authentication. Enable MFA to continue.',
    status: HttpStatus.FORBIDDEN,
  },
};

// The tenant context for row level security is bound by TenantContextInterceptor, which runs right
// after the guards and reads request.organizationId set here.
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    private readonly principals: PrincipalService,
    private readonly apiKeys: ApiKeyAuthService,
    private readonly adminGate: PlatformAdminGate,
    private readonly agencyAuditor: AgencyAccessAuditor,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) {
      return true;
    }
    const request = context.switchToHttp().getRequest<Request>();
    const skipOrg = this.reflector.getAllAndOverride<boolean>(SKIP_ORG_KEY, targets) ?? false;
    const allowApiKey = this.reflector.getAllAndOverride<boolean>(ALLOW_API_KEY, targets) ?? false;

    const apiKeyHeader = request.headers['x-api-key'];
    if (typeof apiKeyHeader === 'string' && apiKeyHeader.length > 0) {
      if (!allowApiKey) {
        throw new DomainError(
          'API_KEY_NOT_ALLOWED',
          'API keys cannot access this endpoint',
          HttpStatus.FORBIDDEN,
        );
      }
      const principal = await this.apiKeys.authenticate(apiKeyHeader, {
        ipAddress: request.ip,
        userAgent: request.headers['user-agent'],
      });
      if (!principal) {
        throw new DomainError('UNAUTHORIZED', 'Invalid API key', HttpStatus.UNAUTHORIZED);
      }
      request.principal = principal;
      request.organizationId = principal.organizationId;
      return true;
    }

    const authorization = request.headers.authorization;
    if (!authorization?.startsWith('Bearer ')) {
      throw new DomainError('UNAUTHORIZED', 'Authentication required', HttpStatus.UNAUTHORIZED);
    }
    const payload = await this.verify(authorization.slice(7));
    const organizationId = this.resolveOrganizationId(request, skipOrg);
    const result = await this.principals.resolveUserPrincipal(payload.sub, organizationId, {
      tokenId: payload.jti,
      sessionId: payload.sid,
      enforceMfa: !skipOrg,
    });
    if (!result.principal) {
      const failure = FAILURES[result.failure];
      throw new DomainError(failure.code, failure.message, failure.status);
    }
    // Reaching a tenant without membership through the platform administrator override needs the
    // same step-up as the operator endpoints.
    if (result.access === 'platform_admin' && !skipOrg) {
      await this.adminGate.assert(result.principal, { ip: request.ip, sessionId: payload.sid });
    }
    if (result.access === 'agency' && result.agencyOrganizationId) {
      await this.agencyAuditor.record(result.principal, result.agencyOrganizationId, {
        method: request.method,
        path: request.path,
        ipAddress: request.ip,
        userAgent: request.headers['user-agent'],
      });
    }
    request.principal = result.principal;
    request.organizationId = organizationId;
    return true;
  }

  private async verify(token: string) {
    try {
      return await this.tokens.verifyAccess(token);
    } catch (error) {
      if (error instanceof DomainError) {
        throw error;
      }
      throw new DomainError(
        'UNAUTHORIZED',
        'Access token is invalid or expired',
        HttpStatus.UNAUTHORIZED,
      );
    }
  }

  private resolveOrganizationId(request: Request, skipOrg: boolean): string | undefined {
    const fromParams = (request.params as Record<string, string | undefined>)?.organizationId;
    const fromHeader = request.headers[ORG_HEADER];
    const candidate = fromParams ?? (typeof fromHeader === 'string' ? fromHeader : undefined);
    if (!candidate) {
      if (skipOrg) {
        return undefined;
      }
      throw new DomainError(
        'ORGANIZATION_REQUIRED',
        `Missing ${ORG_HEADER} header`,
        HttpStatus.BAD_REQUEST,
      );
    }
    if (!isUuid(candidate)) {
      throw new DomainError(
        'ORGANIZATION_REQUIRED',
        'Organization id must be a UUID',
        HttpStatus.BAD_REQUEST,
      );
    }
    return candidate;
  }
}
