import { Prisma } from '@prisma/client';

// Prisma stores DateTime in "timestamp without time zone" columns as UTC wall clock values, while
// a Date bound into $queryRaw arrives as timestamptz. Comparing the two makes PostgreSQL shift by
// the session time zone, so raw queries bind instants through this helper. The expression is a
// constant, so indexes on the column still apply.
export function utcTimestamp(date: Date): Prisma.Sql {
  return Prisma.sql`(${date.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;
}
