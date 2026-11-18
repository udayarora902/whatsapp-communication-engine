import { ForbiddenDomainError } from '../../../common/errors/domain.errors';
import { AuthPrincipal } from '../../../common/types/auth-principal';
import { isAgencyRoleKey } from '../../auth/agency-permissions';

// Agency access is capped, so an agency principal must not mint roles or invitations that carry
// more than the cap, for example the owner role with org:delete.
export function assertAgencyCanGrant(principal: AuthPrincipal, permissions: readonly string[]) {
  if (!isAgencyRoleKey(principal.roleKey) || principal.isPlatformAdmin) {
    return;
  }
  const own = new Set(principal.permissions);
  const excess = permissions.filter((p) => !own.has(p));
  if (excess.length > 0) {
    throw new ForbiddenDomainError('Agency access cannot grant permissions beyond its own');
  }
}
