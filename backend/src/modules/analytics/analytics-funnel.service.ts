import { Injectable } from '@nestjs/common';
import { NotFoundDomainError } from '../../common/errors/domain.errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { CacheService } from '../../infra/redis/cache.service';
import { rangeCacheKey } from './analytics-range';
import { AnalyticsRange, FunnelReport } from './analytics.types';
import { ratio, toNumber } from './overview.aggregation';
import { funnelSql, FunnelSqlRow } from './sql/funnel.sql';

const FUNNEL_TTL_SECONDS = 60;

export function buildFunnel(
  row: FunnelSqlRow | undefined,
  campaignId: string | null,
  range: AnalyticsRange | null,
): FunnelReport {
  const sent = toNumber(row?.sent);
  const delivered = toNumber(row?.delivered);
  const read = toNumber(row?.read);
  const clicked = toNumber(row?.clicked);
  const converted = toNumber(row?.converted);
  return {
    campaignId,
    range: range ? { from: range.from.toISOString(), to: range.to.toISOString() } : null,
    sent,
    delivered,
    read,
    clicked,
    converted,
    rates: {
      deliveryRate: ratio(delivered, sent),
      readRate: ratio(read, delivered),
      clickThroughRate: ratio(clicked, delivered),
      conversionRate: ratio(converted, delivered),
      clickToConversionRate: ratio(converted, clicked),
    },
    attributedRevenueMinor: toNumber(row?.revenueMinor),
  };
}

@Injectable()
export class AnalyticsFunnelService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  async funnel(
    organizationId: string,
    range: AnalyticsRange,
    campaignId?: string,
  ): Promise<FunnelReport> {
    if (campaignId) {
      const campaign = await this.prisma.campaign.findFirst({
        where: { id: campaignId, organizationId, deletedAt: null },
        select: { id: true },
      });
      if (!campaign) {
        throw new NotFoundDomainError('Campaign', campaignId);
      }
    }
    // The campaign id is part of the key so per campaign and aggregate funnels never collide.
    const key = campaignId
      ? `analytics:funnel:${organizationId}:campaign:${campaignId}`
      : `${rangeCacheKey('funnel', organizationId, range)}:all`;
    return this.cache.remember(key, FUNNEL_TTL_SECONDS, async () => {
      const rows = await this.prisma.$queryRaw<FunnelSqlRow[]>(
        funnelSql(organizationId, range, campaignId),
      );
      return buildFunnel(rows[0], campaignId ?? null, campaignId ? null : range);
    });
  }
}
