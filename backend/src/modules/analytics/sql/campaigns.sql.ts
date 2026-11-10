import { Prisma } from '@prisma/client';
import { AnalyticsRange } from '../analytics.types';
import { betweenFilter, channelFilter, col, orgFilter } from './filters.sql';

export interface CampaignSqlRow {
  id: string;
  name: string;
  status: string;
  createdAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
  totalRecipients: number;
  recipients: number;
  sent: number;
  delivered: number;
  read: number;
  replied: number;
  failed: number;
  attributedRevenue: number;
}

export const CAMPAIGN_ROW_LIMIT = 500;

// Recipient milestones are timestamps, so a READ recipient also counts as sent and delivered.
export function campaignTableSql(organizationId: string, range: AnalyticsRange): Prisma.Sql {
  return Prisma.sql`
    SELECT
      c.id, c.name, c.status::text AS status, c."createdAt", c."startedAt", c."completedAt", c."totalRecipients",
      count(r.id)::int AS recipients,
      count(r.id) FILTER (WHERE r."sentAt" IS NOT NULL)::int AS sent,
      count(r.id) FILTER (WHERE r."deliveredAt" IS NOT NULL)::int AS delivered,
      count(r.id) FILTER (WHERE r."readAt" IS NOT NULL)::int AS read,
      count(r.id) FILTER (WHERE r."repliedAt" IS NOT NULL)::int AS replied,
      count(r.id) FILTER (WHERE r.status = 'FAILED')::int AS failed,
      COALESCE(NULLIF(regexp_replace(c.stats->>'attributedRevenue', '[^0-9.]', '', 'g'), '')::numeric, 0)::float8
        AS "attributedRevenue"
    FROM campaigns c
    LEFT JOIN campaign_recipients r ON r."campaignId" = c.id
    WHERE ${orgFilter('c', organizationId)}
      AND c."deletedAt" IS NULL
      AND ${betweenFilter(col('c', 'createdAt'), range)}
      ${channelFilter('c', range)}
    GROUP BY c.id
    ORDER BY c."createdAt" DESC
    LIMIT ${CAMPAIGN_ROW_LIMIT}`;
}
