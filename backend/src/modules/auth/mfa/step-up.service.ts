import { HttpStatus, Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { RedisService } from '../../../infra/redis/redis.service';
import { DomainError } from '../../../common/errors/domain.errors';
import { AuditService } from '../../audit/audit.service';
import { MfaCodeInvalidError } from '../auth.errors';
import { LoginProtectionService, RequestMeta } from '../login-protection.service';
import { MfaService } from './mfa.service';

export const STEP_UP_TTL_SECONDS = 600;

export class MfaRequiredError extends DomainError {
  constructor(message = 'Enable multi-factor authentication to continue') {
    super('MFA_REQUIRED', message, HttpStatus.FORBIDDEN);
  }
}

export class StepUpRequiredError extends DomainError {
  constructor() {
    super(
      'STEP_UP_REQUIRED',
      'Confirm a fresh MFA code at /api/v1/auth/mfa/step-up to continue',
      HttpStatus.FORBIDDEN,
      { stepUpPath: '/api/v1/auth/mfa/step-up', validForSeconds: STEP_UP_TTL_SECONDS },
    );
  }
}

// A recent second factor bound to one session (refresh family). Platform administrator actions
// require it, so a stolen access token alone cannot operate on other tenants.
@Injectable()
export class StepUpService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly mfa: MfaService,
    private readonly protection: LoginProtectionService,
    private readonly audit: AuditService,
  ) {}

  async verify(userId: string, sessionId: string | undefined, code: string, meta: RequestMeta) {
    if (!sessionId) {
      throw new DomainError(
        'STEP_UP_UNAVAILABLE',
        'This session cannot be stepped up. Sign in again.',
        HttpStatus.UNAUTHORIZED,
      );
    }
    const user = await this.prisma.user.findFirst({ where: { id: userId, deletedAt: null } });
    if (!user?.mfaEnabledAt) {
      throw new MfaRequiredError();
    }
    this.protection.assertNotLocked(user);
    const method = await this.mfa.verifySecondFactor(user, { code });
    if (!method) {
      await this.protection.recordFailure(user.id, meta, 'bad_step_up_code');
      throw new MfaCodeInvalidError();
    }
    await this.redis.client.set(this.key(sessionId), userId, 'EX', STEP_UP_TTL_SECONDS);
    await this.audit.record({
      actorUserId: userId,
      action: 'auth.mfa_step_up',
      resourceType: 'user',
      resourceId: userId,
      ...meta,
    });
    return { stepUpExpiresIn: STEP_UP_TTL_SECONDS };
  }

  async isSatisfied(userId: string | undefined, sessionId: string | undefined): Promise<boolean> {
    if (!userId || !sessionId) {
      return false;
    }
    return (await this.redis.client.get(this.key(sessionId))) === userId;
  }

  private key(sessionId: string): string {
    return this.redis.key('auth', 'step-up', sessionId);
  }
}
