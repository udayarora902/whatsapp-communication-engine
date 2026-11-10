import { Prisma } from '@prisma/client';
import { AnalyticsRange } from '../analytics.types';
import { betweenFilter, channelFilter, col, orgFilter } from './filters.sql';

export function agentAssignmentsSql(organizationId: string, range: AnalyticsRange): Prisma.Sql {
  return Prisma.sql`
    SELECT a."assigneeId" AS "userId", count(*)::int AS assigned
    FROM conversation_assignments a
    JOIN conversations c ON c.id = a."conversationId"
    WHERE ${orgFilter('c', organizationId)}
      AND a."assigneeId" IS NOT NULL
      AND ${betweenFilter(col('a', 'assignedAt'), range)}
      ${channelFilter('c', range)}
    GROUP BY a."assigneeId"`;
}

// Resolved counts use resolvedAt; first response averages use conversations created in the range.
export function agentResolutionsSql(organizationId: string, range: AnalyticsRange): Prisma.Sql {
  return Prisma.sql`
    SELECT
      c."assigneeId" AS "userId",
      count(*) FILTER (WHERE ${betweenFilter(col('c', 'resolvedAt'), range)})::int AS resolved,
      avg(EXTRACT(EPOCH FROM (c."firstResponseAt" - c."createdAt"))) FILTER (
        WHERE c."firstResponseAt" IS NOT NULL AND ${betweenFilter(col('c', 'createdAt'), range)}
      )::float8 AS "avgFirstResponseSeconds"
    FROM conversations c
    WHERE ${orgFilter('c', organizationId)}
      AND c."assigneeId" IS NOT NULL
      AND (${betweenFilter(col('c', 'resolvedAt'), range)} OR ${betweenFilter(col('c', 'createdAt'), range)})
      ${channelFilter('c', range)}
    GROUP BY c."assigneeId"`;
}
