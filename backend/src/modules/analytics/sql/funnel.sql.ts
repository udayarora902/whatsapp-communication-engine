import { Prisma } from '@prisma/client';
import { AnalyticsRange } from '../analytics.types';
import { betweenFilter, channelFilter, col, orgFilter } from './filters.sql';

export interface FunnelSqlRow {
  sent: number;
  delivered: number;
  read: number;
  clicked: number;
  converted: number;
  revenueMinor: number | bigint;
}

// A single campaign funnel covers the whole campaign lifetime, so the range only applies to the
// all campaigns view, where it selects campaigns by creation time like the campaigns table.
export function funnelSql(
  organizationId: string,
  range: AnalyticsRange,
  campaignId?: string,
): Prisma.Sql {
  const scope = campaignId
    ? Prisma.sql`AND c.id = ${campaignId}::uuid`
    : Prisma.sql`AND ${betweenFilter(col('c', 'createdAt'), range)} ${channelFilter('c', range)}`;
  return Prisma.sql`
    SELECT
      count(r.id) FILTER (WHERE r."sentAt" IS NOT NULL)::int AS sent,
      count(r.id) FILTER (WHERE r."deliveredAt" IS NOT NULL)::int AS delivered,
      count(r.id) FILTER (WHERE r."readAt" IS NOT NULL)::int AS read,
      count(r.id) FILTER (WHERE r."clickedAt" IS NOT NULL)::int AS clicked,
      count(r.id) FILTER (WHERE r."convertedAt" IS NOT NULL)::int AS converted,
      COALESCE(sum(r."revenueMinor"), 0)::bigint AS "revenueMinor"
    FROM campaigns c
    JOIN campaign_recipients r ON r."campaignId" = c.id
    WHERE ${orgFilter('c', organizationId)}
      AND c."deletedAt" IS NULL
      ${scope}`;
}
