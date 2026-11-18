import { HttpStatus, Injectable } from '@nestjs/common';
import { OrganizationKind, UsageMeter } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { runWithoutTenant } from '../../../infra/tenancy/tenant-context';
import { PaginationQueryDto, paginate } from '../../../common/dto/pagination.dto';
import { DomainError, NotFoundDomainError } from '../../../common/errors/domain.errors';
import { periodKey, uniqueSlug } from '../../../common/utils/slug';
import { PrincipalService } from '../../auth/principal.service';
import { OrganizationsService } from '../organizations.service';
import { CreateClientOrganizationDto } from './agency.dto';

const agencyRequired = () =>
  new DomainError(
    'AGENCY_REQUIRED',
    'Only agency organizations can manage client organizations',
    HttpStatus.FORBIDDEN,
  );

// Client organizations of an agency. The agency's tenant context cannot see client rows under row
// level security, so every query here deliberately leaves the tenant scope after the agency and
// the caller's permission were checked.
@Injectable()
export class AgencyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly organizations: OrganizationsService,
    private readonly principals: PrincipalService,
  ) {}

  async assertAgency(organizationId: string): Promise<void> {
    const org = await this.prisma.organization.findFirst({
      where: { id: organizationId, deletedAt: null },
      select: { kind: true },
    });
    if (org?.kind !== OrganizationKind.AGENCY) {
      throw agencyRequired();
    }
  }

  async createClient(agencyId: string, dto: CreateClientOrganizationDto) {
    await this.assertAgency(agencyId);
    return runWithoutTenant(async () =>
      this.prisma.runInTransaction(async (tx) => {
        const organization = await tx.organization.create({
          data: {
            name: dto.name,
            slug: uniqueSlug(dto.name),
            timezone: dto.timezone,
            country: dto.country,
            kind: OrganizationKind.STANDARD,
            parentOrganizationId: agencyId,
          },
        });
        await this.organizations.seedSystemRoles(tx, organization.id);
        return organization;
      }),
    );
  }

  async listClients(agencyId: string, query: PaginationQueryDto) {
    await this.assertAgency(agencyId);
    return runWithoutTenant(async () => {
      const where = { parentOrganizationId: agencyId, deletedAt: null };
      const [clients, total] = await Promise.all([
        this.prisma.organization.findMany({
          where,
          orderBy: { createdAt: 'asc' },
          skip: query.skip,
          take: query.pageSize,
          select: {
            id: true,
            name: true,
            slug: true,
            isActive: true,
            createdAt: true,
            _count: {
              select: {
                members: { where: { status: 'ACTIVE' as const } },
                channels: { where: { deletedAt: null } },
              },
            },
            subscription: {
              select: { status: true, plan: { select: { key: true, name: true } } },
            },
          },
        }),
        this.prisma.organization.count({ where }),
      ]);
      const usage = await this.prisma.usageLedgerEntry.groupBy({
        by: ['organizationId'],
        where: {
          organizationId: { in: clients.map((c) => c.id) },
          meter: UsageMeter.MESSAGES_SENT,
          periodKey: periodKey(),
        },
        _sum: { quantity: true },
      });
      const sent = new Map(usage.map((u) => [u.organizationId, u._sum.quantity ?? 0]));
      const items = clients.map(({ _count, subscription, ...client }) => ({
        ...client,
        memberCount: _count.members,
        channelCount: _count.channels,
        subscription: subscription
          ? {
              status: subscription.status,
              planKey: subscription.plan.key,
              planName: subscription.plan.name,
            }
          : null,
        messagesThisMonth: sent.get(client.id) ?? 0,
      }));
      return paginate(items, total, query);
    });
  }

  // Detaching hands the client back to its own members. A client without an active owner would be
  // orphaned, so one of its members must be named as the new owner in that case.
  async detach(agencyId: string, clientId: string, newOwnerUserId?: string) {
    await this.assertAgency(agencyId);
    await runWithoutTenant(async () => {
      const client = await this.prisma.organization.findFirst({
        where: { id: clientId, parentOrganizationId: agencyId, deletedAt: null },
        select: { id: true },
      });
      if (!client) {
        throw new NotFoundDomainError('Client organization', clientId);
      }
      await this.ensureOwner(clientId, newOwnerUserId);
      await this.prisma.organization.update({
        where: { id: clientId },
        data: { parentOrganizationId: null },
      });
    });
    await this.principals.invalidateOrganization(clientId);
    return { id: clientId, detached: true };
  }

  private async ensureOwner(clientId: string, newOwnerUserId?: string): Promise<void> {
    const ownerRole = await this.prisma.role.findUnique({
      where: { organizationId_key: { organizationId: clientId, key: 'owner' } },
    });
    if (!ownerRole) {
      throw new NotFoundDomainError('Owner role');
    }
    const owners = await this.prisma.organizationMember.count({
      where: { organizationId: clientId, roleId: ownerRole.id, status: 'ACTIVE' },
    });
    if (owners > 0) {
      return;
    }
    const member = newOwnerUserId
      ? await this.prisma.organizationMember.findUnique({
          where: { organizationId_userId: { organizationId: clientId, userId: newOwnerUserId } },
        })
      : null;
    if (!member || member.status !== 'ACTIVE') {
      throw new DomainError(
        'AGENCY_CLIENT_OWNER_REQUIRED',
        'Name an active member of the client as its new owner before detaching',
        HttpStatus.CONFLICT,
      );
    }
    await this.prisma.organizationMember.update({
      where: { id: member.id },
      data: { roleId: ownerRole.id },
    });
    await this.principals.invalidateMembership(member.userId, clientId);
  }
}
