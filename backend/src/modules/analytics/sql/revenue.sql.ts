import { Prisma } from '@prisma/client';
import { AnalyticsRange } from '../analytics.types';
import { betweenFilter, col } from './filters.sql';

export interface RevenueSqlRow {
  currency: string;
  orders: number;
  amount: number;
}

// IntegrationEvent has no organizationId, so the tenant filter goes through the integration row.
// Amount keys differ per provider; the first present key wins and non numeric characters are stripped.
export function revenueByCurrencySql(organizationId: string, range: AnalyticsRange): Prisma.Sql {
  return Prisma.sql`
    SELECT
      COALESCE(NULLIF(upper(e.payload->>'currency'), ''), 'INR') AS currency,
      count(*)::int AS orders,
      COALESCE(sum(
        NULLIF(regexp_replace(
          COALESCE(e.payload->>'totalAmount', e.payload->>'total_price', e.payload->>'amount', e.payload->>'total', ''),
          '[^0-9.]', '', 'g'
        ), '')::numeric
      ), 0)::float8 AS amount
    FROM integration_events e
    JOIN integrations i ON i.id = e."integrationId"
    WHERE i."organizationId" = ${organizationId}::uuid
      AND e."eventType" = 'order.created'
      AND e."processedAt" IS NOT NULL
      AND ${betweenFilter(col('e', 'processedAt'), range)}
    GROUP BY 1`;
}
