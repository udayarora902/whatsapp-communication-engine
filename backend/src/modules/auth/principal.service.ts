import { Injectable } from '@nestjs/common';
import { ActorType } from '@prisma/client';
import { CacheService } from '../../infra/redis/cache.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { AgencyAccessService } from './agency-access.service';
import { AGENCY_ROLE_PREFIX } from './agency-permissions';
import { readRequireMfa } from './mfa/mfa-settings';
import { UserSecuritySnapshot, UserSecurityStateService } from './user-security-state.service';

export { readRequireMfa };

interface MembershipSnapshot {
  memberId: string;
  roleKey: string;
  permissions: string[];
  status: string;
  requireMfa: boolean;
}

export type PrincipalFailure = 'USER_UNAVAILABLE' | 'NOT_MEMBER' | 'MFA_REQUIRED';

// How the principal reached the organization: its own membership, implicit agency access to a
// client organization, or the platform administrator override.
export type OrganizationAccess = 'member' | 'agency' | 'platform_admin';

export type PrincipalResolution =
  | {
      principal: AuthPrincipal;
      failure?: undefined;
      access?: OrganizationAccess;
      agencyOrganizationId?: string;
    }
  | { principal?: undefined; failure: PrincipalFailure };

export interface ResolveOptions {
  tokenId?: string;
  // The refresh family of the access token, used to honour MFA performed at an SSO provider.
  sessionId?: string;
  // Organization scoped routes enforce security.requireMfa; profile, auth and MFA routes do not,
  // so a member can still enrol.
  enforceMfa?: boolean;
}

@Injectable()
export class PrincipalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
    private readonly userState: UserSecurityStateService,
    private readonly agencyAccess: AgencyAccessService,
  ) {}

  // Kept for callers that only need a principal or nothing, such as the inbox socket gateway.
  async buildUserPrincipal(
    userId: string,
    organizationId?: string,
    tokenId?: string,
    sessionId?: string,
  ): Promise<AuthPrincipal | null> {
    const result = await this.resolveUserPrincipal(userId, organizationId, {
      tokenId,
      sessionId,
      enforceMfa: true,
    });
    return result.principal ?? null;
  }

  async resolveUserPrincipal(
    userId: string,
    organizationId: string | undefined,
    options: ResolveOptions = {},
  ): Promise<PrincipalResolution> {
    const user = await this.userState.get(userId);
    if (!user) {
      return { failure: 'USER_UNAVAILABLE' };
    }
    const principal: AuthPrincipal = {
      actorType: ActorType.USER,
      userId,
      permissions: [],
      isPlatformAdmin: user.isPlatformAdmin,
      tokenId: options.tokenId,
    };
    if (!organizationId) {
      return { principal };
    }
    const membership = await this.loadMembership(userId, organizationId);
    if (membership && membership.status === 'ACTIVE') {
      if (
        options.enforceMfa &&
        membership.requireMfa &&
        !(await this.mfaSatisfied(user, options.sessionId, [organizationId]))
      ) {
        return { failure: 'MFA_REQUIRED' };
      }
      return {
        access: 'member',
        principal: {
          ...principal,
          organizationId,
          memberId: membership.memberId,
          roleKey: membership.roleKey,
          permissions: membership.permissions,
        },
      };
    }
    // A suspended direct membership is an explicit decision of the client, so it is never
    // overridden by agency access.
    if (!membership) {
      const agency = await this.agencyAccess.resolve(userId, organizationId);
      if (agency.granted && agency.agencyOrganizationId) {
        const scopes = [organizationId, agency.agencyOrganizationId];
        if (
          options.enforceMfa &&
          agency.requireMfa &&
          !(await this.mfaSatisfied(user, options.sessionId, scopes))
        ) {
          return { failure: 'MFA_REQUIRED' };
        }
        return {
          access: 'agency',
          agencyOrganizationId: agency.agencyOrganizationId,
          principal: {
            ...principal,
            organizationId,
            roleKey: `${AGENCY_ROLE_PREFIX}${agency.capRoleKey}`,
            permissions: agency.permissions ?? [],
          },
        };
      }
    }
    return user.isPlatformAdmin
      ? { access: 'platform_admin', principal: { ...principal, organizationId } }
      : { failure: 'NOT_MEMBER' };
  }

  async invalidateMembership(userId: string, organizationId: string): Promise<void> {
    await this.cache.forget(`membership:${organizationId}:${userId}`);
    await this.agencyAccess.invalidateUser(userId);
  }

  async invalidateOrganization(organizationId: string): Promise<void> {
    await this.cache.forgetPrefix(`membership:${organizationId}:`);
    await this.agencyAccess.invalidateAll();
  }

  async invalidateUser(userId: string): Promise<void> {
    await this.userState.invalidate(userId);
  }

  private async mfaSatisfied(
    user: UserSecuritySnapshot,
    sessionId: string | undefined,
    organizationIds: string[],
  ): Promise<boolean> {
    if (user.mfaEnabled) {
      return true;
    }
    return sessionId ? this.userState.isSsoMfaTrusted(sessionId, organizationIds) : false;
  }

  private loadMembership(
    userId: string,
    organizationId: string,
  ): Promise<MembershipSnapshot | null> {
    return this.cache.remember(`membership:${organizationId}:${userId}`, 60, async () => {
      const member = await this.prisma.organizationMember.findUnique({
        where: { organizationId_userId: { organizationId, userId } },
        include: {
          role: { select: { key: true, permissions: true } },
          organization: { select: { isActive: true, deletedAt: true, settings: true } },
        },
      });
      if (!member || !member.organization.isActive || member.organization.deletedAt) {
        return null;
      }
      return {
        memberId: member.id,
        roleKey: member.role.key,
        permissions: member.role.permissions,
        status: member.status,
        requireMfa: readRequireMfa(member.organization.settings),
      };
    });
  }
}
