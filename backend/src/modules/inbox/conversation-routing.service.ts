import { Injectable } from '@nestjs/common';
import { AgentAvailability, AssignmentStrategy } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { RedisService } from '../../infra/redis/redis.service';

export interface RoutingCandidate {
  userId: string;
  availability: AgentAvailability;
}

// Online agents are preferred. When nobody is online the away agents still receive work so
// customers are not left waiting, but offline agents never do.
export function filterByAvailability(candidates: RoutingCandidate[]): string[] {
  const online = candidates.filter((c) => c.availability === AgentAvailability.ONLINE);
  const pool = online.length > 0 ? online : candidates.filter((c) => c.availability === 'AWAY');
  return pool.map((c) => c.userId).sort();
}

export function pickRoundRobin(candidates: string[], counter: number): string | null {
  if (candidates.length === 0) {
    return null;
  }
  const index = ((counter % candidates.length) + candidates.length) % candidates.length;
  return candidates[index];
}

export function pickLeastBusy(
  candidates: string[],
  openCounts: Map<string, number>,
): string | null {
  let best: string | null = null;
  let bestCount = Number.POSITIVE_INFINITY;
  for (const userId of candidates) {
    const count = openCounts.get(userId) ?? 0;
    if (count < bestCount) {
      best = userId;
      bestCount = count;
    }
  }
  return best;
}

@Injectable()
export class ConversationRoutingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async teamCandidates(organizationId: string, teamId: string): Promise<string[]> {
    const members = await this.prisma.teamMember.findMany({
      where: { teamId, team: { organizationId } },
      select: { userId: true },
    });
    if (members.length === 0) {
      return [];
    }
    return this.availableMembers(
      organizationId,
      members.map((m) => m.userId),
    );
  }

  async organizationCandidates(organizationId: string): Promise<string[]> {
    return this.availableMembers(organizationId);
  }

  async pickForTeam(
    organizationId: string,
    team: { id: string; assignmentStrategy: AssignmentStrategy },
    strategyOverride?: AssignmentStrategy,
  ): Promise<string | null> {
    const strategy = strategyOverride ?? team.assignmentStrategy;
    if (strategy === AssignmentStrategy.MANUAL) {
      return null;
    }
    const candidates = await this.teamCandidates(organizationId, team.id);
    if (candidates.length === 0) {
      return null;
    }
    if (strategy === AssignmentStrategy.ROUND_ROBIN) {
      const counter = await this.nextRoundRobinCounter(organizationId, team.id);
      return pickRoundRobin(candidates, counter);
    }
    return this.leastBusy(organizationId, candidates);
  }

  async pickLeastBusyInOrganization(organizationId: string): Promise<string | null> {
    const candidates = await this.organizationCandidates(organizationId);
    if (candidates.length === 0) {
      return null;
    }
    return this.leastBusy(organizationId, candidates);
  }

  private async leastBusy(organizationId: string, candidates: string[]): Promise<string | null> {
    const grouped = await this.prisma.conversation.groupBy({
      by: ['assigneeId'],
      where: { organizationId, status: 'OPEN', assigneeId: { in: candidates } },
      _count: { _all: true },
    });
    const counts = new Map<string, number>();
    for (const row of grouped) {
      if (row.assigneeId) {
        counts.set(row.assigneeId, row._count._all);
      }
    }
    return pickLeastBusy(candidates, counts);
  }

  // The counter lives in Redis so every API replica continues the same rotation.
  private async nextRoundRobinCounter(organizationId: string, teamId: string): Promise<number> {
    const key = this.redis.key('inbox', 'rr', organizationId, teamId);
    const counter = await this.redis.client.incr(key);
    return counter - 1;
  }

  private async availableMembers(organizationId: string, userIds?: string[]): Promise<string[]> {
    const memberships = await this.prisma.organizationMember.findMany({
      where: {
        organizationId,
        status: 'ACTIVE',
        userId: userIds ? { in: userIds } : undefined,
        availability: { in: [AgentAvailability.ONLINE, AgentAvailability.AWAY] },
        user: { isActive: true, deletedAt: null },
      },
      select: { userId: true, availability: true },
    });
    return filterByAvailability(memberships);
  }
}
