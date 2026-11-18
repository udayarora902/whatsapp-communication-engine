import { HttpStatus, Injectable } from '@nestjs/common';
import { Organization, Prisma } from '@prisma/client';
import { PrismaService, TransactionClient } from '../../infra/prisma/prisma.service';
import { DomainError, NotFoundDomainError } from '../../common/errors/domain.errors';
import { uniqueSlug } from '../../common/utils/slug';
import { PrincipalService, readRequireMfa } from '../auth/principal.service';
import { SYSTEM_ROLES } from '../rbac/system-roles';
import { UpdateOrganizationDto } from './dto/organizations.dto';
import { assertPlatformKeysUnchanged, mergeSettings } from './settings-merge';

@Injectable()
export class OrganizationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly principals: PrincipalService,
  ) {}

  async createWithOwner(
    name: string,
    ownerUserId: string,
    options: { timezone?: string; country?: string } = {},
  ): Promise<Organization> {
    return this.prisma.runInTransaction(async (tx) => {
      const organization = await tx.organization.create({
        data: {
          name,
          slug: uniqueSlug(name),
          timezone: options.timezone,
          country: options.country,
        },
      });
      const roles = await this.seedSystemRoles(tx, organization.id);
      const owner = roles.find((r) => r.key === 'owner');
      if (!owner) {
        throw new Error('Owner role missing after seeding');
      }
      await tx.organizationMember.create({
        data: { organizationId: organization.id, userId: ownerUserId, roleId: owner.id },
      });
      return organization;
    });
  }

  async seedSystemRoles(tx: TransactionClient, organizationId: string) {
    await tx.role.createMany({
      data: SYSTEM_ROLES.map((r) => ({
        organizationId,
        key: r.key,
        name: r.name,
        description: r.description,
        permissions: r.permissions,
        isSystem: true,
      })),
      skipDuplicates: true,
    });
    return tx.role.findMany({ where: { organizationId, isSystem: true } });
  }

  async getById(organizationId: string) {
    const organization = await this.prisma.organization.findFirst({
      where: { id: organizationId, deletedAt: null },
      include: {
        subscription: { include: { plan: { select: { key: true, name: true, limits: true } } } },
      },
    });
    if (!organization) {
      throw new NotFoundDomainError('Organization', organizationId);
    }
    return organization;
  }

  // Settings are merged into the stored object rather than replacing it, so a client that sends
  // one section never wipes another, including platform controlled keys it may not change.
  async update(
    organizationId: string,
    dto: UpdateOrganizationDto,
    actor: { isPlatformAdmin: boolean } = { isPlatformAdmin: false },
  ): Promise<Organization> {
    let settings: Prisma.InputJsonValue | undefined;
    if (dto.settings !== undefined) {
      const current = await this.prisma.organization.findUnique({
        where: { id: organizationId },
        select: { settings: true },
      });
      const merged = mergeSettings(current?.settings, dto.settings);
      assertPlatformKeysUnchanged(current?.settings, merged, actor.isPlatformAdmin);
      settings = merged as Prisma.InputJsonValue;
    }
    const data: Prisma.OrganizationUpdateInput = {
      name: dto.name,
      timezone: dto.timezone,
      country: dto.country,
      settings,
    };
    const updated = await this.prisma.organization.update({ where: { id: organizationId }, data });
    if (dto.settings !== undefined) {
      // Membership and agency snapshots cache security and agency settings, so they are rebuilt.
      await this.principals.invalidateOrganization(organizationId);
    }
    return updated;
  }

  // Turning on requireMfa without MFA on the acting account would lock that admin out of every
  // organization route, so it is refused until the actor has enrolled.
  async assertCanApplySecuritySettings(
    actorUserId: string | undefined,
    settings: Record<string, unknown>,
  ): Promise<void> {
    if (!readRequireMfa(settings as Prisma.JsonValue) || !actorUserId) {
      return;
    }
    const actor = await this.prisma.user.findUnique({
      where: { id: actorUserId },
      select: { mfaEnabledAt: true },
    });
    if (!actor?.mfaEnabledAt) {
      throw new DomainError(
        'MFA_SETUP_REQUIRED',
        'Enable multi-factor authentication on your account before requiring it for the organization',
        HttpStatus.CONFLICT,
      );
    }
  }

  async readSecuritySettings(organizationId: string): Promise<{ requireMfa: boolean }> {
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { settings: true },
    });
    return { requireMfa: readRequireMfa(org?.settings) };
  }

  async softDelete(organizationId: string): Promise<void> {
    await this.prisma.organization.update({
      where: { id: organizationId },
      data: { deletedAt: new Date(), isActive: false },
    });
  }

  async listForUser(userId: string) {
    const memberships = await this.prisma.organizationMember.findMany({
      where: { userId, status: 'ACTIVE', organization: { isActive: true, deletedAt: null } },
      include: {
        organization: {
          select: { id: true, name: true, slug: true, timezone: true, country: true },
        },
        role: { select: { key: true, name: true, permissions: true } },
      },
      orderBy: { joinedAt: 'asc' },
    });
    return memberships.map((m) => ({
      ...m.organization,
      role: m.role.key,
      roleName: m.role.name,
      permissions: m.role.permissions,
    }));
  }
}
