import { HttpStatus, Injectable } from '@nestjs/common';
import { DomainError } from '../../common/errors/domain.errors';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { isIpAllowed } from '../api-keys/ip-allowlist';
import { MfaRequiredError, StepUpRequiredError, StepUpService } from './mfa/step-up.service';
import { UserSecurityStateService } from './user-security-state.service';

export const PLATFORM_ADMIN_ALLOWED_IPS_ENV = 'PLATFORM_ADMIN_ALLOWED_IPS';

let cachedRaw: string | undefined;
let cachedList: string[] = [];

// Read from the environment on each check so operators can change it with a restart of the
// process manager only, and parsed once per distinct value. Invalid entries never match, so a
// list of only invalid entries denies everyone rather than allowing everyone.
export function platformAdminAllowlist(
  raw = process.env[PLATFORM_ADMIN_ALLOWED_IPS_ENV],
): string[] {
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedList = (raw ?? '')
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
  }
  return cachedList;
}

export interface AdminRequestContext {
  ip?: string;
  sessionId?: string;
}

// Extra conditions for platform administrator power: an allowed source address, MFA enrolled on
// the account and a step-up verification within the last ten minutes on this session.
@Injectable()
export class PlatformAdminGate {
  constructor(
    private readonly stepUp: StepUpService,
    private readonly userState: UserSecurityStateService,
  ) {}

  async assert(principal: AuthPrincipal, context: AdminRequestContext): Promise<void> {
    const allowlist = platformAdminAllowlist();
    if (allowlist.length > 0 && !isIpAllowed(context.ip, allowlist)) {
      throw new DomainError(
        'IP_NOT_ALLOWED',
        'Platform administration is not allowed from this address',
        HttpStatus.FORBIDDEN,
      );
    }
    const state = principal.userId ? await this.userState.get(principal.userId) : null;
    if (!state?.mfaEnabled) {
      throw new MfaRequiredError('Platform administrators must enable multi-factor authentication');
    }
    if (!(await this.stepUp.isSatisfied(principal.userId, context.sessionId))) {
      throw new StepUpRequiredError();
    }
  }
}
