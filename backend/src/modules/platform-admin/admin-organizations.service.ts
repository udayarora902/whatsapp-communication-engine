import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { NotFoundDomainError } from '../../common/errors/domain.errors';
import { paginate } from '../../common/dto/pagination.dto';
import { PrincipalService } from '../auth/principal.service';
import { AdminOrganizationsQueryDto } from './platform-admin.dto';

const ORGANIZATION_SUMMARY = {
  id: true,
  name: true,
  slug: true,
  country: true,
  timezone: true,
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
}
