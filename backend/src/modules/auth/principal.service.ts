import { Injectable } from '@nestjs/common';
import { ActorType, Prisma } from '@prisma/client';
import { CacheService } from '../../infra/redis/cache.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { UserSecurityStateService } from './user-security-state.service';

interface MembershipSnapshot {
  memberId: string;
  roleKey: string;
  permissions: string[];
  status: string;
  requireMfa: boolean;
}

export type PrincipalFailure = 'USER_UNAVAILABLE' | 'NOT_MEMBER' | 'MFA_REQUIRED';

export type PrincipalResolution =
  | { principal: AuthPrincipal; failure?: undefined }
  | { principal?: undefined; failure: PrincipalFailure };

export interface ResolveOptions {
  tokenId?: string;
  // Organization scoped routes enforce security.requireMfa; profile, auth and MFA routes do not,
  // so a member can still enrol.
  enforceMfa?: boolean;
}

export function readRequireMfa(settings: Prisma.JsonValue | null | undefined): boolean {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    return false;
  }
  const security = (settings as Record<string, unknown>).security;
  if (!security || typeof security !== 'object' || Array.isArray(security)) {
    return false;
  }
  return (security as Record<string, unknown>).requireMfa === true;
}

@Injectable()
export class PrincipalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
    private readonly userState: UserSecurityStateService,
  ) {}

  // Kept for callers that only need a principal or nothing, such as the inbox socket gateway.
  async buildUserPrincipal(
    userId: string,
    organizationId?: string,
    tokenId?: string,
  ): Promise<AuthPrincipal | null> {
    const result = await this.resolveUserPrincipal(userId, organizationId, {
      tokenId,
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
    if (!membership || membership.status !== 'ACTIVE') {
      return user.isPlatformAdmin
        ? { principal: { ...principal, organizationId } }
        : { failure: 'NOT_MEMBER' };
    }
    if (options.enforceMfa && membership.requireMfa && !user.mfaEnabled) {
      return { failure: 'MFA_REQUIRED' };
    }
    return {
      principal: {
        ...principal,
        organizationId,
        memberId: membership.memberId,
        roleKey: membership.roleKey,
        permissions: membership.permissions,
      },
    };
  }

  async invalidateMembership(userId: string, organizationId: string): Promise<void> {
    await this.cache.forget(`membership:${organizationId}:${userId}`);
  }

  async invalidateOrganization(organizationId: string): Promise<void> {
    await this.cache.forgetPrefix(`membership:${organizationId}:`);
  }

  async invalidateUser(userId: string): Promise<void> {
    await this.userState.invalidate(userId);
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
