import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AgentRow, AnalyticsRange } from './analytics.types';
import { AssignedRow, mergeAgentRows, ResolvedRow, toNumber } from './overview.aggregation';
import { agentAssignmentsSql, agentResolutionsSql } from './sql/agents.sql';

@Injectable()
export class AnalyticsAgentsService {
  constructor(private readonly prisma: PrismaService) {}

  async agents(organizationId: string, range: AnalyticsRange): Promise<AgentRow[]> {
    const [assignedRaw, resolvedRaw] = await Promise.all([
      this.prisma.$queryRaw<Array<{ userId: string; assigned: number }>>(
        agentAssignmentsSql(organizationId, range),
      ),
      this.prisma.$queryRaw<
        Array<{ userId: string; resolved: number; avgFirstResponseSeconds: number | null }>
      >(agentResolutionsSql(organizationId, range)),
    ]);
    const assigned: AssignedRow[] = assignedRaw.map((r) => ({
      userId: r.userId,
      assigned: toNumber(r.assigned),
    }));
    const resolved: ResolvedRow[] = resolvedRaw.map((r) => ({
      userId: r.userId,
      resolved: toNumber(r.resolved),
      avgFirstResponseSeconds:
        r.avgFirstResponseSeconds === null ? null : toNumber(r.avgFirstResponseSeconds),
    }));
    const userIds = Array.from(new Set([...assigned, ...resolved].map((r) => r.userId)));
    // Only members of this organization are named, so ids from another tenant can never leak names.
    const members = userIds.length
      ? await this.prisma.organizationMember.findMany({
          where: { organizationId, userId: { in: userIds } },
          select: { userId: true, user: { select: { fullName: true } } },
        })
      : [];
    const names = new Map(members.map((m) => [m.userId, m.user.fullName]));
    return mergeAgentRows(assigned, resolved, names);
  }
}
