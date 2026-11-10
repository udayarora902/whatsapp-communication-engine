import { Injectable } from '@nestjs/common';
import { ForbiddenDomainError } from '../../common/errors/domain.errors';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { Permission } from './permissions.catalog';

@Injectable()
export class AuthorizationService {
  hasAll(principal: AuthPrincipal, required: readonly string[]): boolean {
    if (principal.isPlatformAdmin) {
      return true;
    }
    const granted = new Set(principal.permissions);
    return required.every((p) => granted.has(p));
  }

  hasAny(principal: AuthPrincipal, candidates: readonly string[]): boolean {
    if (principal.isPlatformAdmin) {
      return true;
    }
    const granted = new Set(principal.permissions);
    return candidates.some((p) => granted.has(p));
  }

  assert(principal: AuthPrincipal, ...required: Permission[]): void {
    if (!this.hasAll(principal, required)) {
      throw new ForbiddenDomainError(`Missing permission: ${required.join(', ')}`);
    }
  }
}
