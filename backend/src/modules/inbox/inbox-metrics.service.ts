import { Injectable } from '@nestjs/common';
import { ConversationStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { USER_SUMMARY_SELECT, UserSummary } from './conversation-presenters';
import { CsatReportsService } from './csat-reports.service';
import { utcTimestamp } from '../messaging/sql-time';

export interface InboxMetrics {
  byStatus: Record<ConversationStatus, number>;
  unassigned: number;
  breached: number;
  resolutionBreached: number;
  medianFirstResponseSeconds: number | null;
  perAgentOpen: Array<{ user: UserSummary | null; userId: string; open: number }>;
  csat: {
    sent: number;
    responded: number;
    responseRate: number | null;
    averageRating: number | null;
    satisfactionRate: number | null;
  };
  since: string;
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

@Injectable()
export class InboxMetricsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly csat: CsatReportsService,
  ) {}

  async snapshot(organizationId: string, now: Date = new Date()): Promise<InboxMetrics> {
    const since = new Date(now.getTime() - SEVEN_DAYS_MS);
    const [statusRows, unassigned, breached, resolutionBreached, median, agentRows, csat] =
      await Promise.all([
        this.prisma.conversation.groupBy({
          by: ['status'],
          where: { organizationId },
          _count: { _all: true },
        }),
        this.prisma.conversation.count({
          where: { organizationId, assigneeId: null, status: { in: ['OPEN', 'PENDING'] } },
        }),
        this.prisma.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`
        SELECT COUNT(*)::bigint AS count FROM "conversations"
        WHERE "organizationId" = ${organizationId}::uuid
          AND "status" = 'OPEN'
          AND "firstResponseAt" IS NULL
          AND ("firstResponseBreachedAt" IS NOT NULL OR ("metadata" ->> 'slaBreachedAt') IS NOT NULL)`),
        this.prisma.conversation.count({
          where: {
            organizationId,
            resolutionBreachedAt: { not: null },
            resolvedAt: null,
            status: { in: ['OPEN', 'PENDING', 'SNOOZED'] },
          },
        }),
        this.prisma.$queryRaw<Array<{ median: number | null }>>(Prisma.sql`
        SELECT percentile_cont(0.5) WITHIN GROUP (
          ORDER BY EXTRACT(EPOCH FROM ("firstResponseAt" - "createdAt"))
        ) AS median
        FROM "conversations"
        WHERE "organizationId" = ${organizationId}::uuid
          AND "firstResponseAt" IS NOT NULL
          AND "createdAt" >= ${utcTimestamp(since)}`),
        this.prisma.conversation.groupBy({
          by: ['assigneeId'],
          where: { organizationId, status: 'OPEN', assigneeId: { not: null } },
          _count: { _all: true },
        }),
        this.csat.summary(organizationId, { from: since, to: now }),
      ]);
    const byStatus = Object.fromEntries(
      Object.values(ConversationStatus).map((s) => [s, 0]),
    ) as Record<ConversationStatus, number>;
    for (const row of statusRows) {
      byStatus[row.status] = row._count._all;
    }
    const agentIds = agentRows.map((r) => r.assigneeId).filter((id): id is string => Boolean(id));
    const users = agentIds.length
      ? await this.prisma.user.findMany({
          where: { id: { in: agentIds } },
          select: USER_SUMMARY_SELECT,
        })
      : [];
    const userMap = new Map(users.map((u) => [u.id, u]));
    const medianValue = median[0]?.median;
    return {
      byStatus,
      unassigned,
      breached: Number(breached[0]?.count ?? 0),
      resolutionBreached,
      medianFirstResponseSeconds:
        medianValue === null || medianValue === undefined ? null : Math.round(Number(medianValue)),
      perAgentOpen: agentRows
        .filter((r) => r.assigneeId)
        .map((r) => ({
          userId: r.assigneeId as string,
          user: userMap.get(r.assigneeId as string) ?? null,
          open: r._count._all,
        }))
        .sort((a, b) => b.open - a.open),
      csat: {
        sent: csat.sent,
        responded: csat.responded,
        responseRate: csat.responseRate,
        averageRating: csat.averageRating,
        satisfactionRate: csat.satisfactionRate,
      },
      since: since.toISOString(),
    };
  }
}
