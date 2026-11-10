import { Prisma } from '@prisma/client';
import { AnalyticsRange } from '../analytics.types';

// Shared fragments. Every builder takes the organization id so no query can be built without a tenant.
export function orgFilter(alias: string, organizationId: string): Prisma.Sql {
  return Prisma.sql`${Prisma.raw(alias)}."organizationId" = ${organizationId}::uuid`;
}

export function channelFilter(alias: string, range: AnalyticsRange): Prisma.Sql {
  return range.channelId
    ? Prisma.sql`AND ${Prisma.raw(alias)}."channelId" = ${range.channelId}::uuid`
    : Prisma.empty;
}

export function betweenFilter(column: Prisma.Sql, range: AnalyticsRange): Prisma.Sql {
  return Prisma.sql`${column} >= ${range.from} AND ${column} < ${range.to}`;
}

export function col(alias: string, name: string): Prisma.Sql {
  return Prisma.raw(`${alias}."${name}"`);
}
