import { Injectable } from '@nestjs/common';
import { CampaignRecipientStatus } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { attributionWindow, readAttributionSettings } from '../links/attribution';
import { VariantCounts } from './ab/campaign-ab-winner';
import { RecipientStatusCounts } from './campaigns.contracts';
import { EngagementCounts } from './campaign-stats';

export interface StatsBreakdown {
  counts: RecipientStatusCounts;
  engagement: EngagementCounts;
  // One entry per assigned variant; holdout rows (variantKey null) are reported separately.
  variants: VariantCounts[];
  holdoutPending: number;
  holdoutTotal: number;
}

const SENT: CampaignRecipientStatus[] = ['QUEUED', 'SENT', 'DELIVERED', 'READ', 'REPLIED'];
const DELIVERED: CampaignRecipientStatus[] = ['DELIVERED', 'READ', 'REPLIED'];
const READ: CampaignRecipientStatus[] = ['READ', 'REPLIED'];

function sum(counts: RecipientStatusCounts, statuses: CampaignRecipientStatus[]): number {
  return statuses.reduce((total, status) => total + (counts[status] ?? 0), 0);
}

// Statuses only move forward, so a READ or REPLIED row also counts as delivered and sent.
export function variantCountsFromStatuses(
  key: string,
  counts: RecipientStatusCounts,
  extra: { clicked: number; converted: number; revenueMinor: number },
): VariantCounts {
  return {
    key,
    assigned: Object.values(counts).reduce((total, n) => total + (n ?? 0), 0),
    sent: sum(counts, SENT),
    delivered: sum(counts, DELIVERED),
    read: sum(counts, READ),
    replied: counts.REPLIED ?? 0,
    ...extra,
  };
}

// Aggregations behind campaign stats and the A/B report. Two grouped queries over
// campaign_recipients (served by the campaignId, variantKey, status index) plus one count of raw
// link clicks.
@Injectable()
export class CampaignStatsQueries {
  constructor(private readonly prisma: PrismaService) {}

  async load(organizationId: string, campaignId: string): Promise<StatsBreakdown> {
    const [byStatus, byVariant, clicks] = await Promise.all([
      this.prisma.campaignRecipient.groupBy({
        by: ['variantKey', 'status'],
        where: { campaignId, campaign: { organizationId } },
        _count: { _all: true },
      }),
      this.prisma.campaignRecipient.groupBy({
        by: ['variantKey'],
        where: { campaignId, campaign: { organizationId } },
        _count: { clickedAt: true, convertedAt: true },
        _sum: { revenueMinor: true },
      }),
      this.prisma.linkClick.count({ where: { organizationId, campaignId, isBot: false } }),
    ]);
    const counts: RecipientStatusCounts = {};
    const perVariant = new Map<string, RecipientStatusCounts>();
    let holdoutPending = 0;
    let holdoutTotal = 0;
    for (const row of byStatus) {
      const n = row._count._all;
      counts[row.status] = (counts[row.status] ?? 0) + n;
      if (row.variantKey === null) {
        holdoutTotal += n;
        holdoutPending += row.status === 'PENDING' ? n : 0;
        continue;
      }
      const bucket = perVariant.get(row.variantKey) ?? {};
      bucket[row.status] = (bucket[row.status] ?? 0) + n;
      perVariant.set(row.variantKey, bucket);
    }
    const engagement: EngagementCounts = {
      clicked: clicks,
      uniqueClicks: 0,
      converted: 0,
      revenueMinor: 0,
    };
    const extras = new Map<string, { clicked: number; converted: number; revenueMinor: number }>();
    for (const row of byVariant) {
      const extra = {
        clicked: row._count.clickedAt,
        converted: row._count.convertedAt,
        revenueMinor: row._sum.revenueMinor ?? 0,
      };
      engagement.uniqueClicks += extra.clicked;
      engagement.converted += extra.converted;
      engagement.revenueMinor += extra.revenueMinor;
      if (row.variantKey !== null) {
        extras.set(row.variantKey, extra);
      }
    }
    const variants = Array.from(perVariant.entries())
      .map(([key, statusCounts]) =>
        variantCountsFromStatuses(
          key,
          statusCounts,
          extras.get(key) ?? { clicked: 0, converted: 0, revenueMinor: 0 },
        ),
      )
      .sort((a, b) => a.key.localeCompare(b.key));
    return { counts, engagement, variants, holdoutPending, holdoutTotal };
  }

  // Click attribution in the links domain takes precedence over reply attribution. Any human click
  // on a campaign link inside the organization's click window means the order belongs to the links
  // domain, which records it on the recipient. Checking the stored clicks keeps the outcome
  // independent of which order.created listener runs first.
  async hasAttributableClick(
    organizationId: string,
    contactId: string,
    orderAt: Date,
  ): Promise<boolean> {
    const org = await this.prisma.organization.findFirst({
      where: { id: organizationId },
      select: { settings: true },
    });
    const { clickWindowDays } = readAttributionSettings(org?.settings);
    const window = attributionWindow(orderAt, clickWindowDays);
    const clicks = await this.prisma.linkClick.count({
      where: {
        organizationId,
        contactId,
        isBot: false,
        campaignId: { not: null },
        clickedAt: { gte: window.from, lte: window.to },
      },
    });
    return clicks > 0;
  }
}
