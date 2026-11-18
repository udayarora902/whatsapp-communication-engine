import { Injectable } from '@nestjs/common';
import { CsatResponse, Prisma } from '@prisma/client';
import { Paginated, paginate } from '../../common/dto/pagination.dto';
import { ValidationDomainError } from '../../common/errors/domain.errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { USER_SUMMARY_SELECT, UserSummary } from './conversation-presenters';
import { isSatisfied } from './csat';
import { CsatRangeQueryDto, ListCsatQueryDto } from './dto/csat.dto';

const DEFAULT_RANGE_MS = 30 * 24 * 3600_000;
const MAX_RANGE_MS = 366 * 24 * 3600_000;

export interface CsatGroupStats {
  sent: number;
  responded: number;
  responseRate: number | null;
  averageRating: number | null;
}

export interface CsatSummary extends CsatGroupStats {
  from: string;
  to: string;
  satisfactionRate: number | null;
  distribution: Record<'1' | '2' | '3' | '4' | '5', number>;
  perAgent: Array<CsatGroupStats & { userId: string; user: UserSummary | null }>;
  perTeam: Array<CsatGroupStats & { teamId: string; name: string | null }>;
}

function ratio(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 10000) / 10000 : null;
}

function rounded(value: number | null | undefined): number | null {
  return value === null || value === undefined ? null : Math.round(value * 100) / 100;
}

interface GroupRow {
  key: string | null;
  sent: number;
  responded: number;
  average: number | null;
}

@Injectable()
export class CsatReportsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(organizationId: string, query: ListCsatQueryDto): Promise<Paginated<CsatResponse>> {
    const where: Prisma.CsatResponseWhereInput = {
      organizationId,
      status: query.status,
      rating: query.rating,
      assigneeId: query.assigneeId,
      teamId: query.teamId,
      conversationId: query.conversationId,
      contactId: query.contactId,
      sentAt: query.from || query.to ? { gte: query.from, lt: query.to } : undefined,
    };
    const [items, total] = await Promise.all([
      this.prisma.csatResponse.findMany({
        where,
        orderBy: [{ sentAt: 'desc' }, { id: 'asc' }],
        skip: query.skip,
        take: query.pageSize,
      }),
      this.prisma.csatResponse.count({ where }),
    ]);
    return paginate(items, total, query);
  }

  resolveRange(query: CsatRangeQueryDto, now: Date = new Date()): { from: Date; to: Date } {
    const to = query.to ?? now;
    const from = query.from ?? new Date(to.getTime() - DEFAULT_RANGE_MS);
    if (from >= to) {
      throw new ValidationDomainError('from must be before to');
    }
    if (to.getTime() - from.getTime() > MAX_RANGE_MS) {
      throw new ValidationDomainError('The range may span at most 366 days');
    }
    return { from, to };
  }

  // Surveys are bucketed by sentAt. Response rate is answered over sent, satisfaction is ratings of
  // four or five over answered.
  async summary(organizationId: string, range: { from: Date; to: Date }): Promise<CsatSummary> {
    const where: Prisma.CsatResponseWhereInput = {
      organizationId,
      sentAt: { gte: range.from, lt: range.to },
    };
    const rated = { ...where, rating: { not: null } };
    const [sent, totals, distribution, agents, teams] = await Promise.all([
      this.prisma.csatResponse.count({ where }),
      this.prisma.csatResponse.aggregate({
        where: rated,
        _avg: { rating: true },
        _count: { _all: true },
      }),
      this.prisma.csatResponse.groupBy({ by: ['rating'], where: rated, _count: { _all: true } }),
      this.groupBy(where, 'assigneeId'),
      this.groupBy(where, 'teamId'),
    ]);
    const responded = totals._count._all;
    const histogram = { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 };
    let satisfied = 0;
    for (const row of distribution) {
      if (row.rating !== null && row.rating >= 1 && row.rating <= 5) {
        histogram[String(row.rating) as keyof typeof histogram] = row._count._all;
        satisfied += isSatisfied(row.rating) ? row._count._all : 0;
      }
    }
    const userIds = agents.map((a) => a.key).filter((id): id is string => Boolean(id));
    const teamIds = teams.map((t) => t.key).filter((id): id is string => Boolean(id));
    const [users, teamRows] = await Promise.all([
      userIds.length
        ? this.prisma.user.findMany({ where: { id: { in: userIds } }, select: USER_SUMMARY_SELECT })
        : [],
      teamIds.length
        ? this.prisma.team.findMany({
            where: { organizationId, id: { in: teamIds } },
            select: { id: true, name: true },
          })
        : [],
    ]);
    const userMap = new Map(users.map((u) => [u.id, u]));
    const teamMap = new Map(teamRows.map((t) => [t.id, t.name]));
    const stats = (row: GroupRow): CsatGroupStats => ({
      sent: row.sent,
      responded: row.responded,
      responseRate: ratio(row.responded, row.sent),
      averageRating: rounded(row.average),
    });
    return {
      from: range.from.toISOString(),
      to: range.to.toISOString(),
      sent,
      responded,
      responseRate: ratio(responded, sent),
      averageRating: rounded(totals._avg.rating),
      satisfactionRate: ratio(satisfied, responded),
      distribution: histogram,
      perAgent: agents
        .filter((row) => row.key)
        .map((row) => ({
          userId: row.key as string,
          user: userMap.get(row.key as string) ?? null,
          ...stats(row),
        })),
      perTeam: teams
        .filter((row) => row.key)
        .map((row) => ({
          teamId: row.key as string,
          name: teamMap.get(row.key as string) ?? null,
          ...stats(row),
        })),
    };
  }

  private async groupBy(
    where: Prisma.CsatResponseWhereInput,
    field: 'assigneeId' | 'teamId',
  ): Promise<GroupRow[]> {
    const [all, rated] = await Promise.all([
      this.prisma.csatResponse.groupBy({ by: [field], where, _count: { _all: true } }),
      this.prisma.csatResponse.groupBy({
        by: [field],
        where: { ...where, rating: { not: null } },
        _count: { _all: true },
        _avg: { rating: true },
      }),
    ]);
    const ratedMap = new Map(rated.map((r) => [r[field], r]));
    return all
      .map((row) => {
        const answered = ratedMap.get(row[field]);
        return {
          key: row[field],
          sent: row._count._all,
          responded: answered?._count._all ?? 0,
          average: answered?._avg.rating ?? null,
        };
      })
      .sort((a, b) => b.sent - a.sent);
  }
}
