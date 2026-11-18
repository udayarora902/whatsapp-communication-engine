import { Injectable } from '@nestjs/common';
import { OrganizationKind } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { CacheService } from '../../infra/redis/cache.service';
import { agencyPermissions, readAgencyAccessRoleKey } from './agency-permissions';
import { readRequireMfa } from './mfa/mfa-settings';

export interface AgencyAccessSnapshot {
  granted: boolean;
  agencyOrganizationId?: string;
  capRoleKey?: string;
  permissions?: string[];
  // True when either the client or the agency requires MFA.
  requireMfa?: boolean;
}

const DENIED: AgencyAccessSnapshot = { granted: false };
const TTL_SECONDS = 60;

// Implicit access of agency members to the agency's client organizations. Results, including
// denials, are cached as briefly as direct memberships and dropped by the same invalidation hooks.
@Injectable()
export class AgencyAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  resolve(userId: string, organizationId: string): Promise<AgencyAccessSnapshot> {
    return this.cache.remember(`agency-access:${userId}:${organizationId}`, TTL_SECONDS, () =>
      this.load(userId, organizationId),
    );
  }

  async invalidateUser(userId: string): Promise<void> {
    await this.cache.forgetPrefix(`agency-access:${userId}:`);
  }

  // Agency, role or settings changes can affect any member's access to any client, and they are
  // rare, so the whole agency access cache is dropped.
  async invalidateAll(): Promise<void> {
    await this.cache.forgetPrefix('agency-access:');
  }

  private async load(userId: string, organizationId: string): Promise<AgencyAccessSnapshot> {
    const client = await this.prisma.organization.findFirst({
      where: { id: organizationId, isActive: true, deletedAt: null },
      select: {
        settings: true,
        parentOrganization: {
          select: { id: true, kind: true, isActive: true, deletedAt: true, settings: true },
        },
      },
    });
    const agency = client?.parentOrganization;
    if (!client || !agency || agency.kind !== OrganizationKind.AGENCY) {
      return DENIED;
    }
    if (!agency.isActive || agency.deletedAt) {
      return DENIED;
    }
    const member = await this.prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId: agency.id, userId } },
      select: { status: true, role: { select: { permissions: true } } },
    });
    if (!member || member.status !== 'ACTIVE') {
      return DENIED;
    }
    const capRoleKey = readAgencyAccessRoleKey(client.settings);
    const cap = await this.prisma.role.findUnique({
      where: { organizationId_key: { organizationId, key: capRoleKey } },
      select: { permissions: true },
    });
    const permissions = cap ? agencyPermissions(member.role.permissions, cap.permissions) : [];
    if (permissions.length === 0) {
      return DENIED;
    }
    return {
      granted: true,
      agencyOrganizationId: agency.id,
      capRoleKey,
      permissions,
      requireMfa: readRequireMfa(client.settings) || readRequireMfa(agency.settings),
    };
  }
}
