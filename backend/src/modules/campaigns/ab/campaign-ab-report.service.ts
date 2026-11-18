import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { CampaignsService } from '../campaigns.service';
import { CampaignStatsQueries } from '../campaign-stats.queries';
import { AB_SIGNIFICANCE_LEVEL, AbWinnerMetric, readAbConfig } from './campaign-ab.types';
import { twoProportionZTest } from './campaign-ab-significance';
import { CampaignAbService } from './campaign-ab.service';
import { VariantMetrics, metricSuccesses, rankVariants } from './campaign-ab-winner';

export interface SignificanceHint {
  metric: AbWinnerMetric;
  leader: string;
  runnerUp: string;
  zScore: number;
  pValue: number;
  significant: boolean;
}

// Compares the two best variants on the winner metric. With more than two variants this is a
// hint, not a corrected multiple comparison, which the response states through its shape.
export function significanceHint(
  metrics: VariantMetrics[],
  metric: AbWinnerMetric,
): SignificanceHint | null {
  if (metrics.length < 2) {
    return null;
  }
  const [leader, runnerUp] = rankVariants(metrics, metric);
  const result = twoProportionZTest(
    { successes: metricSuccesses(leader, metric), trials: leader.delivered },
    { successes: metricSuccesses(runnerUp, metric), trials: runnerUp.delivered },
  );
  return {
    metric,
    leader: leader.key,
    runnerUp: runnerUp.key,
    zScore: result.zScore,
    pValue: result.pValue,
    significant: result.pValue < AB_SIGNIFICANCE_LEVEL,
  };
}

@Injectable()
export class CampaignAbReportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly campaigns: CampaignsService,
    private readonly queries: CampaignStatsQueries,
    private readonly ab: CampaignAbService,
  ) {}

  async report(organizationId: string, campaignId: string) {
    const campaign = await this.campaigns.findOrThrow(organizationId, campaignId);
    const config = readAbConfig(campaign.abTest);
    if (!config) {
      return { campaignId, enabled: false, variants: [] };
    }
    const [variants, metrics, breakdown] = await Promise.all([
      this.prisma.campaignVariant.findMany({
        where: { campaignId, campaign: { organizationId } },
        orderBy: { key: 'asc' },
      }),
      this.ab.variantMetrics(organizationId, campaignId),
      this.queries.load(organizationId, campaignId),
    ]);
    const metricsByKey = new Map(metrics.map((m) => [m.key, m]));
    return {
      campaignId,
      enabled: true,
      status: campaign.status,
      config: {
        testAudiencePercent: config.testAudiencePercent,
        winnerMetric: config.winnerMetric,
        decideAfterMinutes: config.decideAfterMinutes,
        autoSendWinner: config.autoSendWinner,
      },
      decideAt: config.decideAt ?? null,
      winnerSelectedAt: campaign.winnerSelectedAt,
      holdoutReleasedAt: config.holdoutReleasedAt ?? null,
      holdout: { total: breakdown.holdoutTotal, pending: breakdown.holdoutPending },
      variants: variants.map((v) => ({
        key: v.key,
        name: v.name,
        templateId: v.templateId,
        weight: v.weight,
        isWinner: v.isWinner,
        metrics: metricsByKey.get(v.key) ?? null,
      })),
      significance: significanceHint(metrics, config.winnerMetric),
    };
  }
}
