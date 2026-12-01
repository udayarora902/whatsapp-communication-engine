import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ValidationDomainError } from '../../common/errors/domain.errors';
import { DomainEventPublisher } from '../../common/events/domain-event.publisher';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { InboundReferral } from '../channels/providers/provider.interface';
import { AdAttributionService, AdConversionTotals } from './ad-attribution.service';
import { MESSAGING_EVENTS } from './messaging.contracts';
import { utcTimestamp } from './sql-time';

export interface StoredReferral extends InboundReferral {
  messageId: string;
  receivedAt: string;
}

export interface AdReferralSourceSummary extends AdConversionTotals {
  sourceId: string;
  sourceType: string | null;
  headline: string | null;
  sourceUrl: string | null;
  conversations: number;
  firstMessageAt: string;
  lastMessageAt: string;
}

const MAX_RANGE_DAYS = 366;
const DEFAULT_RANGE_DAYS = 30;

// Click to WhatsApp attribution. The first referral a conversation receives is kept (first touch);
// later referrals on the same conversation are ignored. Orders are credited to ads by
// AdAttributionService and reported here beside the conversation counts.
@Injectable()
export class AdReferralService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: DomainEventPublisher,
    private readonly conversions: AdAttributionService,
  ) {}

  async attach(input: {
    organizationId: string;
    conversationId: string;
    contactId: string;
    messageId: string;
    receivedAt: Date;
    referral: InboundReferral;
  }): Promise<boolean> {
    const stored: StoredReferral = {
      ...input.referral,
      messageId: input.messageId,
      receivedAt: input.receivedAt.toISOString(),
    };
    // The null guard in the where clause makes first touch atomic under concurrent webhooks.
    const updated = await this.prisma.conversation.updateMany({
      where: {
        id: input.conversationId,
        organizationId: input.organizationId,
        referral: { equals: Prisma.DbNull },
      },
      data: {
        referral: stored as unknown as Prisma.InputJsonValue,
        referralSourceId: input.referral.sourceId ?? null,
      },
    });
    if (updated.count === 0) {
      return false;
    }
    this.events.publish(MESSAGING_EVENTS.AD_REFERRAL, input.organizationId, {
      conversationId: input.conversationId,
      contactId: input.contactId,
      sourceId: input.referral.sourceId ?? null,
      sourceType: input.referral.sourceType ?? null,
      ctwaClid: input.referral.ctwaClid ?? null,
    });
    return true;
  }

  async summary(
    organizationId: string,
    range: { from?: Date; to?: Date },
  ): Promise<{ from: string; to: string; sources: AdReferralSourceSummary[] }> {
    const to = range.to ?? new Date();
    const from = range.from ?? new Date(to.getTime() - DEFAULT_RANGE_DAYS * 86400000);
    if (from >= to) {
      throw new ValidationDomainError('from must be before to');
    }
    if (to.getTime() - from.getTime() > MAX_RANGE_DAYS * 86400000) {
      throw new ValidationDomainError(`The range may span at most ${MAX_RANGE_DAYS} days`);
    }
    // receivedAt lives in the referral JSON as an ISO instant, so it is compared as timestamptz
    // and converted to UTC wall clock like every other raw time comparison.
    const received = Prisma.sql`((c."referral"->>'receivedAt')::timestamptz AT TIME ZONE 'UTC')`;
    const rows = await this.prisma.$queryRaw<
      Array<{
        sourceId: string;
        sourceType: string | null;
        headline: string | null;
        sourceUrl: string | null;
        conversations: number;
        firstMessageAt: Date;
        lastMessageAt: Date;
      }>
    >(Prisma.sql`
      SELECT c."referralSourceId" AS "sourceId",
             MAX(c."referral"->>'sourceType') AS "sourceType",
             MAX(c."referral"->>'headline') AS "headline",
             MAX(c."referral"->>'sourceUrl') AS "sourceUrl",
             COUNT(*)::int AS "conversations",
             MIN(${received}) AS "firstMessageAt",
             MAX(${received}) AS "lastMessageAt"
      FROM "conversations" c
      WHERE c."organizationId" = ${organizationId}::uuid
        AND c."referralSourceId" IS NOT NULL
        AND ${received} >= ${utcTimestamp(from)}
        AND ${received} < ${utcTimestamp(to)}
      GROUP BY c."referralSourceId"
      ORDER BY "conversations" DESC, "sourceId" ASC
      LIMIT 500`);
    const totals = await this.conversions.totalsBySource(organizationId, from, to);
    return {
      from: from.toISOString(),
      to: to.toISOString(),
      sources: rows.map((r) => ({
        ...r,
        conversions: totals.get(r.sourceId)?.conversions ?? 0,
        revenue: totals.get(r.sourceId)?.revenue ?? [],
        firstMessageAt: asUtcIso(r.firstMessageAt),
        lastMessageAt: asUtcIso(r.lastMessageAt),
      })),
    };
  }
}

// Values from "timestamp without time zone" expressions come back as Dates built from UTC wall
// clock, which is already the instant we want.
function asUtcIso(value: Date): string {
  return value.toISOString();
}
