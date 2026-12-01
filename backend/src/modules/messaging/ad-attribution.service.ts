import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { DomainEventPublisher } from '../../common/events/domain-event.publisher';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { attributionWindow, readAdWindowDays, toMinorUnits } from '../links/attribution';
import { MESSAGING_EVENTS } from './messaging.contracts';
import { utcTimestamp } from './sql-time';

export interface OrderForAdAttribution {
  contactId: string;
  orderId: string;
  amount: unknown;
  currency?: string | null;
  orderAt: Date;
}

export interface AdConversionPayload extends Record<string, unknown> {
  sourceId: string;
  conversationId: string;
  contactId: string;
  orderId: string;
  revenueMinor: number;
  currency: string | null;
}

export interface AdConversionTotals {
  conversions: number;
  revenue: Array<{ currency: string | null; revenueMinor: number }>;
}

const ORDER_ID_MAX = 200;

// Credits orders to Click to WhatsApp ads. Each conversation keeps its first referral, and among
// the contact's referred conversations inside the window the most recent one wins. This is
// independent of campaign click attribution: an order can be credited to both.
@Injectable()
export class AdAttributionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: DomainEventPublisher,
  ) {}

  // Returns the credited source id, or null when no referred conversation qualifies or the order
  // was already credited.
  async attributeOrder(
    organizationId: string,
    order: OrderForAdAttribution,
  ): Promise<string | null> {
    const revenueMinor = toMinorUnits(order.amount);
    if (revenueMinor === null || !order.orderId || order.orderId.length > ORDER_ID_MAX) {
      return null;
    }
    const org = await this.prisma.organization.findFirst({
      where: { id: organizationId },
      select: { settings: true },
    });
    if (!org) {
      return null;
    }
    const window = attributionWindow(order.orderAt, readAdWindowDays(org.settings));
    const received = Prisma.sql`((c."referral"->>'receivedAt')::timestamptz AT TIME ZONE 'UTC')`;
    const [match] = await this.prisma.$queryRaw<Array<{ id: string; sourceId: string }>>(
      Prisma.sql`
        SELECT c."id", c."referralSourceId" AS "sourceId"
        FROM "conversations" c
        WHERE c."organizationId" = ${organizationId}::uuid
          AND c."contactId" = ${order.contactId}::uuid
          AND c."referralSourceId" IS NOT NULL
          AND ${received} >= ${utcTimestamp(window.from)}
          AND ${received} <= ${utcTimestamp(window.to)}
        ORDER BY ${received} DESC, c."id" DESC
        LIMIT 1`,
    );
    if (!match) {
      return null;
    }
    const currency = order.currency ? order.currency.toUpperCase().slice(0, 8) : null;
    // The unique key on organization and order makes redelivered order events a no op.
    const created = await this.prisma.adConversion.createMany({
      data: {
        organizationId,
        sourceId: match.sourceId,
        conversationId: match.id,
        contactId: order.contactId,
        orderId: order.orderId,
        revenueMinor,
        currency,
      },
      skipDuplicates: true,
    });
    if (created.count === 0) {
      return null;
    }
    this.events.publish<AdConversionPayload>(MESSAGING_EVENTS.AD_CONVERSION, organizationId, {
      sourceId: match.sourceId,
      conversationId: match.id,
      contactId: order.contactId,
      orderId: order.orderId,
      revenueMinor,
      currency,
    });
    return match.sourceId;
  }

  // Conversions of conversations whose referral arrived inside the range, so they line up with the
  // conversation counts of the same summary. Revenue is split by currency and never converted.
  async totalsBySource(
    organizationId: string,
    from: Date,
    to: Date,
  ): Promise<Map<string, AdConversionTotals>> {
    const received = Prisma.sql`((c."referral"->>'receivedAt')::timestamptz AT TIME ZONE 'UTC')`;
    const rows = await this.prisma.$queryRaw<
      Array<{ sourceId: string; currency: string | null; conversions: number; revenue: bigint }>
    >(Prisma.sql`
      SELECT a."sourceId", a."currency", COUNT(*)::int AS "conversions",
             SUM(a."revenueMinor")::bigint AS "revenue"
      FROM "ad_conversions" a
      JOIN "conversations" c ON c."id" = a."conversationId"
      WHERE a."organizationId" = ${organizationId}::uuid
        AND c."organizationId" = ${organizationId}::uuid
        AND ${received} >= ${utcTimestamp(from)}
        AND ${received} < ${utcTimestamp(to)}
      GROUP BY a."sourceId", a."currency"
      ORDER BY a."sourceId", a."currency" NULLS LAST
      LIMIT 5000`);
    const totals = new Map<string, AdConversionTotals>();
    for (const row of rows) {
      const entry = totals.get(row.sourceId) ?? { conversions: 0, revenue: [] };
      entry.conversions += row.conversions;
      entry.revenue.push({ currency: row.currency, revenueMinor: Number(row.revenue) });
      totals.set(row.sourceId, entry);
    }
    return totals;
  }
}
