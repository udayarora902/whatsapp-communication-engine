import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ValidationDomainError } from '../../../common/errors/domain.errors';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { GrowthSupportService } from '../common/growth-support.service';
import { GrowthSummaryQueryDto } from '../dto/summary.dto';
import { GROWTH_SOURCES } from '../growth.constants';

const DAY_MS = 24 * 3600 * 1000;
const DEFAULT_RANGE_DAYS = 30;
const MAX_RANGE_DAYS = 366;
const MAX_ROWS = 200;

export const CONTACT_SOURCE_BUCKETS = [
  'entry_link',
  'widget',
  'whatsapp_inbound',
  'import',
  'api',
  'other',
] as const;
export type ContactSourceBucket = (typeof CONTACT_SOURCE_BUCKETS)[number];

// Timestamp columns are stored without a zone in UTC, so bounds are converted explicitly.
function utc(date: Date): Prisma.Sql {
  return Prisma.sql`(${date.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;
}

export function conversionRate(conversations: number, clicks: number): number {
  return clicks > 0 ? Math.round((conversations / clicks) * 10000) / 10000 : 0;
}

@Injectable()
export class GrowthSummaryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly support: GrowthSupportService,
  ) {}

  resolveRange(query: GrowthSummaryQueryDto): { from: Date; to: Date } {
    const to = query.to ? new Date(query.to) : new Date();
    const from = query.from
      ? new Date(query.from)
      : new Date(to.getTime() - DEFAULT_RANGE_DAYS * DAY_MS);
    if (from > to) {
      throw new ValidationDomainError('from must be before to');
    }
    if (to.getTime() - from.getTime() > MAX_RANGE_DAYS * DAY_MS) {
      throw new ValidationDomainError(`The range cannot exceed ${MAX_RANGE_DAYS} days`);
    }
    return { from, to };
  }

  async summary(organizationId: string, query: GrowthSummaryQueryDto) {
    const { from, to } = this.resolveRange(query);
    const [entryLinks, widgets, newContactsBySource] = await Promise.all([
      this.entryLinkStats(organizationId, from, to),
      this.widgetStats(organizationId, from, to),
      this.newContactsBySource(organizationId, from, to),
    ]);
    const clicks = entryLinks.reduce((sum, l) => sum + l.clicks, 0);
    const conversations = entryLinks.reduce((sum, l) => sum + l.conversationsStarted, 0);
    return {
      range: { from: from.toISOString(), to: to.toISOString() },
      totals: {
        clicks,
        conversationsStarted: conversations,
        conversionRate: conversionRate(conversations, clicks),
        widgetOptIns: widgets.reduce((sum, w) => sum + w.optIns, 0),
        newContacts: Object.values(newContactsBySource).reduce((sum, n) => sum + n, 0),
      },
      entryLinks,
      widgets,
      newContactsBySource,
    };
  }

  private async entryLinkStats(organizationId: string, from: Date, to: Date) {
    const [links, grouped] = await Promise.all([
      this.prisma.whatsAppEntryLink.findMany({
        where: { organizationId },
        orderBy: { createdAt: 'desc' },
        take: MAX_ROWS,
        select: {
          id: true,
          name: true,
          slug: true,
          isActive: true,
          clickCount: true,
          conversationCount: true,
        },
      }),
      this.prisma.conversation.groupBy({
        by: ['entryLinkId'],
        where: { organizationId, entryLinkId: { not: null }, createdAt: { gte: from, lte: to } },
        _count: { _all: true },
      }),
    ]);
    const started = new Map(grouped.map((g) => [g.entryLinkId, g._count._all]));
    return Promise.all(
      links.map(async (link) => {
        const clicks = await this.support.clicksBetween(link.id, from, to);
        const conversationsStarted = started.get(link.id) ?? 0;
        return {
          id: link.id,
          name: link.name,
          slug: link.slug,
          isActive: link.isActive,
          clicks,
          conversationsStarted,
          conversionRate: conversionRate(conversationsStarted, clicks),
          lifetimeClicks: link.clickCount,
          lifetimeConversations: link.conversationCount,
        };
      }),
    );
  }

  private async widgetStats(organizationId: string, from: Date, to: Date) {
    const [widgets, rows] = await Promise.all([
      this.prisma.chatWidget.findMany({
        where: { organizationId },
        orderBy: { createdAt: 'desc' },
        take: MAX_ROWS,
        select: { id: true, name: true, isActive: true },
      }),
      this.prisma.$queryRaw<Array<{ widgetId: string | null; count: number }>>(Prisma.sql`
        SELECT cr."evidence" ->> 'widgetId' AS "widgetId", COUNT(*)::int AS count
        FROM "consent_records" cr
        JOIN "contacts" c ON c."id" = cr."contactId"
        WHERE c."organizationId" = ${organizationId}::uuid
          AND cr."source" = ${GROWTH_SOURCES.WIDGET}
          AND cr."status" = 'OPTED_IN'
          AND cr."recordedAt" >= ${utc(from)}
          AND cr."recordedAt" <= ${utc(to)}
        GROUP BY 1`),
    ]);
    const counts = new Map(rows.map((r) => [r.widgetId, r.count]));
    return widgets.map((w) => ({ ...w, optIns: counts.get(w.id) ?? 0 }));
  }

  // Contacts created in the range, bucketed by how they arrived. A chat started from an entry
  // link creates the contact as whatsapp_inbound, so the attribution or consent row reclassifies it.
  private async newContactsBySource(
    organizationId: string,
    from: Date,
    to: Date,
  ): Promise<Record<ContactSourceBucket, number>> {
    const rows = await this.prisma.$queryRaw<Array<{ bucket: string; count: number }>>(Prisma.sql`
      SELECT CASE
          WHEN EXISTS (
            SELECT 1 FROM "conversations" cv
            WHERE cv."contactId" = c."id" AND cv."organizationId" = c."organizationId"
              AND cv."entryLinkId" IS NOT NULL
          ) OR EXISTS (
            SELECT 1 FROM "consent_records" cr
            WHERE cr."contactId" = c."id" AND cr."source" = ${GROWTH_SOURCES.ENTRY_LINK}
          ) THEN 'entry_link'
          WHEN c."source" = ${GROWTH_SOURCES.WIDGET} THEN 'widget'
          WHEN c."source" IN ('whatsapp_inbound', 'inbound') THEN 'whatsapp_inbound'
          WHEN c."source" = 'import' THEN 'import'
          WHEN c."source" = 'api' THEN 'api'
          ELSE 'other'
        END AS bucket,
        COUNT(*)::int AS count
      FROM "contacts" c
      WHERE c."organizationId" = ${organizationId}::uuid
        AND c."deletedAt" IS NULL
        AND c."createdAt" >= ${utc(from)}
        AND c."createdAt" <= ${utc(to)}
      GROUP BY 1`);
    const result = Object.fromEntries(CONTACT_SOURCE_BUCKETS.map((b) => [b, 0])) as Record<
      ContactSourceBucket,
      number
    >;
    for (const row of rows) {
      if ((CONTACT_SOURCE_BUCKETS as readonly string[]).includes(row.bucket)) {
        result[row.bucket as ContactSourceBucket] = row.count;
      }
    }
    return result;
  }
}
