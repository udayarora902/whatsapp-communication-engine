import { HttpStatus, Injectable } from '@nestjs/common';
import { OrganizationKind, Prisma } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { DomainError, NotFoundDomainError } from '../../common/errors/domain.errors';
import { paginate } from '../../common/dto/pagination.dto';
import { PrincipalService } from '../auth/principal.service';
import { mergeSettings, readEvolutionEnabled } from '../organizations/settings-merge';
import { AdminOrganizationsQueryDto } from './platform-admin.dto';

const ORGANIZATION_SUMMARY = {
  id: true,
  name: true,
  slug: true,
  country: true,
  timezone: true,
  kind: true,
  parentOrganizationId: true,
  isActive: true,
  createdAt: true,
  deletedAt: true,
  _count: { select: { members: { where: { status: 'ACTIVE' as const } } } },
  subscription: {
    select: {
      status: true,
      trialEndsAt: true,
      currentPeriodEnd: true,
      plan: { select: { key: true, name: true } },
    },
  },
} satisfies Prisma.OrganizationSelect;

type OrganizationSummary = Prisma.OrganizationGetPayload<{ select: typeof ORGANIZATION_SUMMARY }>;

function toView(org: OrganizationSummary) {
  const { _count, ...rest } = org;
  return { ...rest, memberCount: _count.members };
}

// Cross tenant reads and writes for platform operators. Callers are guarded by PlatformAdminOnly
// and never run inside a tenant context.
@Injectable()
export class AdminOrganizationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly principals: PrincipalService,
  ) {}

  async list(query: AdminOrganizationsQueryDto) {
    const search = query.search?.trim();
    const where: Prisma.OrganizationWhereInput = search
      ? {
          OR: [
            { name: { contains: search, mode: 'insensitive' } },
            { slug: { contains: search, mode: 'insensitive' } },
          ],
        }
      : {};
    const [items, total] = await Promise.all([
      this.prisma.organization.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: query.skip,
        take: query.pageSize,
        select: ORGANIZATION_SUMMARY,
      }),
      this.prisma.organization.count({ where }),
    ]);
    return paginate(items.map(toView), total, query);
  }

  async get(organizationId: string) {
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { ...ORGANIZATION_SUMMARY, settings: true, updatedAt: true },
    });
    if (!org) {
      throw new NotFoundDomainError('Organization', organizationId);
    }
    const owners = await this.prisma.organizationMember.findMany({
      where: { organizationId, role: { key: 'owner' } },
      take: 20,
      select: { user: { select: { id: true, email: true, fullName: true } } },
    });
    return { ...toView(org), owners: owners.map((o) => o.user) };
  }

  async setActive(organizationId: string, isActive: boolean) {
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { id: true, isActive: true, deletedAt: true },
    });
    if (!org || (isActive && org.deletedAt)) {
      throw new NotFoundDomainError('Organization', organizationId);
    }
    await this.prisma.organization.update({ where: { id: organizationId }, data: { isActive } });
    // Membership snapshots carry the organization status, so cached access must end now.
    await this.principals.invalidateOrganization(organizationId);
    return { id: organizationId, isActive, previous: org.isActive };
  }

  // Agencies cannot be nested: a client organization never becomes an agency, and an agency with
  // client organizations cannot be turned back into a standard organization.
  async setKind(organizationId: string, kind: OrganizationKind) {
    const org = await this.prisma.organization.findFirst({
      where: { id: organizationId, deletedAt: null },
      select: { id: true, kind: true, parentOrganizationId: true },
    });
    if (!org) {
      throw new NotFoundDomainError('Organization', organizationId);
    }
    if (kind === OrganizationKind.AGENCY && org.parentOrganizationId) {
      throw new DomainError(
        'AGENCY_NESTING_NOT_ALLOWED',
        'A client organization of an agency cannot become an agency',
        HttpStatus.CONFLICT,
      );
    }
    if (kind === OrganizationKind.STANDARD && org.kind === OrganizationKind.AGENCY) {
      const clients = await this.prisma.organization.count({
        where: { parentOrganizationId: organizationId },
      });
      if (clients > 0) {
        throw new DomainError(
          'AGENCY_HAS_CLIENTS',
          'Detach every client organization before converting the agency',
          HttpStatus.CONFLICT,
          { clients },
        );
      }
    }
    await this.prisma.organization.update({ where: { id: organizationId }, data: { kind } });
    await this.principals.invalidateOrganization(organizationId);
    return { id: organizationId, kind, previous: org.kind };
  }

  // settings.channels.evolutionEnabled is reserved for operators (ADR 0004); tenants cannot set it.
  async setEvolutionEnabled(organizationId: string, enabled: boolean) {
    const org = await this.prisma.organization.findFirst({
      where: { id: organizationId, deletedAt: null },
      select: { settings: true },
    });
    if (!org) {
      throw new NotFoundDomainError('Organization', organizationId);
    }
    const settings = mergeSettings(org.settings, { channels: { evolutionEnabled: enabled } });
    await this.prisma.organization.update({
      where: { id: organizationId },
      data: { settings: settings as Prisma.InputJsonValue },
    });
    return {
      id: organizationId,
      evolutionEnabled: enabled,
      previous: readEvolutionEnabled(org.settings) === true,
    };
  }
}
