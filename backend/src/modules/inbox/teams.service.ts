import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import {
  ConflictDomainError,
  NotFoundDomainError,
  ValidationDomainError,
} from '../../common/errors/domain.errors';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { AuditService } from '../audit/audit.service';
import { USER_SUMMARY_SELECT } from './conversation-presenters';
import { CreateTeamDto, TeamMemberDto, UpdateTeamDto } from './dto/teams.dto';

const TEAM_INCLUDE = {
  members: {
    include: { user: { select: USER_SUMMARY_SELECT } },
    orderBy: { createdAt: 'asc' as const },
  },
  _count: { select: { conversations: true } },
} satisfies Prisma.TeamInclude;

@Injectable()
export class TeamsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  list(organizationId: string) {
    return this.prisma.team.findMany({
      where: { organizationId },
      orderBy: { name: 'asc' },
      include: TEAM_INCLUDE,
    });
  }

  async get(organizationId: string, teamId: string) {
    const team = await this.prisma.team.findFirst({
      where: { id: teamId, organizationId },
      include: TEAM_INCLUDE,
    });
    if (!team) {
      throw new NotFoundDomainError('Team', teamId);
    }
    return team;
  }

  async create(organizationId: string, dto: CreateTeamDto, principal: AuthPrincipal) {
    await this.assertNameFree(organizationId, dto.name);
    const team = await this.prisma.team.create({
      data: {
        organizationId,
        name: dto.name,
        description: dto.description,
        assignmentStrategy: dto.assignmentStrategy,
      },
      include: TEAM_INCLUDE,
    });
    await this.audit.recordFor(principal, {
      action: 'team.created',
      resourceType: 'team',
      resourceId: team.id,
      metadata: { name: team.name, assignmentStrategy: team.assignmentStrategy },
    });
    return team;
  }

  async update(
    organizationId: string,
    teamId: string,
    dto: UpdateTeamDto,
    principal: AuthPrincipal,
  ) {
    const team = await this.get(organizationId, teamId);
    if (dto.name && dto.name !== team.name) {
      await this.assertNameFree(organizationId, dto.name);
    }
    const updated = await this.prisma.team.update({
      where: { id: team.id },
      data: {
        name: dto.name,
        description: dto.description,
        assignmentStrategy: dto.assignmentStrategy,
      },
      include: TEAM_INCLUDE,
    });
    await this.audit.recordFor(principal, {
      action: 'team.updated',
      resourceType: 'team',
      resourceId: team.id,
      metadata: { fields: Object.keys(dto) },
    });
    return updated;
  }

  async remove(organizationId: string, teamId: string, principal: AuthPrincipal): Promise<void> {
    const team = await this.get(organizationId, teamId);
    // Conversations keep working because the foreign key nulls teamId on delete.
    await this.prisma.team.delete({ where: { id: team.id } });
    await this.audit.recordFor(principal, {
      action: 'team.deleted',
      resourceType: 'team',
      resourceId: team.id,
      metadata: { name: team.name },
    });
  }

  async addMember(
    organizationId: string,
    teamId: string,
    dto: TeamMemberDto,
    principal: AuthPrincipal,
  ) {
    const team = await this.get(organizationId, teamId);
    await this.assertOrganizationMember(organizationId, dto.userId);
    await this.prisma.runInTransaction(async (tx) => {
      await tx.teamMember.upsert({
        where: { teamId_userId: { teamId: team.id, userId: dto.userId } },
        update: { isLead: dto.isLead ?? undefined },
        create: { teamId: team.id, userId: dto.userId, isLead: dto.isLead ?? false },
      });
      if (dto.isLead) {
        await tx.teamMember.updateMany({
          where: { teamId: team.id, userId: { not: dto.userId } },
          data: { isLead: false },
        });
      }
    });
    await this.audit.recordFor(principal, {
      action: 'team.member_added',
      resourceType: 'team',
      resourceId: team.id,
      metadata: { userId: dto.userId, isLead: dto.isLead ?? false },
    });
    return this.get(organizationId, teamId);
  }

  async removeMember(
    organizationId: string,
    teamId: string,
    userId: string,
    principal: AuthPrincipal,
  ) {
    const team = await this.get(organizationId, teamId);
    const result = await this.prisma.teamMember.deleteMany({ where: { teamId: team.id, userId } });
    if (result.count === 0) {
      throw new NotFoundDomainError('Team member', userId);
    }
    await this.audit.recordFor(principal, {
      action: 'team.member_removed',
      resourceType: 'team',
      resourceId: team.id,
      metadata: { userId },
    });
    return this.get(organizationId, teamId);
  }

  async setLead(organizationId: string, teamId: string, userId: string, principal: AuthPrincipal) {
    const team = await this.get(organizationId, teamId);
    if (!team.members.some((m) => m.userId === userId)) {
      throw new ValidationDomainError('The lead must already be a member of the team', { userId });
    }
    await this.prisma.runInTransaction(async (tx) => {
      await tx.teamMember.updateMany({ where: { teamId: team.id }, data: { isLead: false } });
      await tx.teamMember.update({
        where: { teamId_userId: { teamId: team.id, userId } },
        data: { isLead: true },
      });
    });
    await this.audit.recordFor(principal, {
      action: 'team.lead_changed',
      resourceType: 'team',
      resourceId: team.id,
      metadata: { userId },
    });
    return this.get(organizationId, teamId);
  }

  async leadUserIds(organizationId: string, teamId: string): Promise<string[]> {
    const leads = await this.prisma.teamMember.findMany({
      where: { teamId, isLead: true, team: { organizationId } },
      select: { userId: true },
    });
    return leads.map((l) => l.userId);
  }

  private async assertNameFree(organizationId: string, name: string): Promise<void> {
    const existing = await this.prisma.team.findUnique({
      where: { organizationId_name: { organizationId, name } },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictDomainError('A team with this name already exists', { name });
    }
  }

  private async assertOrganizationMember(organizationId: string, userId: string): Promise<void> {
    const member = await this.prisma.organizationMember.findFirst({
      where: { organizationId, userId, status: 'ACTIVE' },
      select: { id: true },
    });
    if (!member) {
      throw new ValidationDomainError('User is not an active member of this organization', {
        userId,
      });
    }
  }
}
