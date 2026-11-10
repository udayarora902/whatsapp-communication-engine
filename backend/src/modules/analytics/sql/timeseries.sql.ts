import { Prisma } from '@prisma/client';
import { AnalyticsRange, TimeseriesInterval } from '../analytics.types';
import { betweenFilter, channelFilter, col, orgFilter } from './filters.sql';

export interface TimeseriesSqlRow {
  bucket: Date;
  direction: string;
  count: number;
}

// date_trunc accepts the unit as a text parameter, so the interval is bound rather than interpolated.
export function messageTimeseriesSql(
  organizationId: string,
  range: AnalyticsRange,
  interval: TimeseriesInterval,
): Prisma.Sql {
  return Prisma.sql`
    SELECT date_trunc(${interval}, m."createdAt") AS bucket, m.direction::text AS direction, count(*)::int AS count
    FROM messages m
    WHERE ${orgFilter('m', organizationId)}
      AND ${betweenFilter(col('m', 'createdAt'), range)}
      ${channelFilter('m', range)}
    GROUP BY 1, 2
    ORDER BY 1`;
}
