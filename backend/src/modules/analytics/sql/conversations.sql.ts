import { Prisma } from '@prisma/client';
import { AnalyticsRange } from '../analytics.types';
import { betweenFilter, channelFilter, col, orgFilter } from './filters.sql';

export interface ConversationMediansRow {
  medianFirstResponseSeconds: number | null;
  medianResolutionSeconds: number | null;
}

// Medians over conversations created in the range. percentile_cont ignores NULL durations.
export function conversationMediansSql(organizationId: string, range: AnalyticsRange): Prisma.Sql {
  return Prisma.sql`
    SELECT
      percentile_cont(0.5) WITHIN GROUP (
        ORDER BY EXTRACT(EPOCH FROM (c."firstResponseAt" - c."createdAt"))
      )::float8 AS "medianFirstResponseSeconds",
      percentile_cont(0.5) WITHIN GROUP (
        ORDER BY EXTRACT(EPOCH FROM (c."resolvedAt" - c."createdAt"))
      )::float8 AS "medianResolutionSeconds"
    FROM conversations c
    WHERE ${orgFilter('c', organizationId)}
      AND ${betweenFilter(col('c', 'createdAt'), range)}
      ${channelFilter('c', range)}`;
}
