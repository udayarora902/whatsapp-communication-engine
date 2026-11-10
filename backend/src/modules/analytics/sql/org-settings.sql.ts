import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { ScheduledReportsSettings } from '../analytics.types';

// Replaces the analytics key only, leaving every other settings key untouched in a single statement.
export async function writeAnalyticsSettings(
  prisma: PrismaService,
  organizationId: string,
  value: ScheduledReportsSettings,
): Promise<void> {
  const json = JSON.stringify(value);
  await prisma.$executeRaw(Prisma.sql`
    UPDATE organizations
    SET settings = settings || jsonb_build_object('analytics', ${json}::jsonb)
    WHERE id = ${organizationId}::uuid`);
}

export function readAnalyticsSettings(
  settings: Prisma.JsonValue | null | undefined,
): ScheduledReportsSettings {
  const root = settings && typeof settings === 'object' && !Array.isArray(settings) ? settings : {};
  const analytics = (root as Record<string, unknown>).analytics;
  const record =
    analytics && typeof analytics === 'object' && !Array.isArray(analytics)
      ? (analytics as Record<string, unknown>)
      : {};
  const recipients = Array.isArray(record.recipients)
    ? record.recipients.filter((r): r is string => typeof r === 'string')
    : [];
  return { weekly: record.weekly === true, recipients };
}
