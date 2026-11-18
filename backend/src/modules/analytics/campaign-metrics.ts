import { CampaignRow, CampaignTotals } from './analytics.types';
import { ratio, toNumber } from './overview.aggregation';
import { CampaignSqlRow } from './sql/campaigns.sql';

export type AttributionSource = 'click' | 'reply' | 'none';

export function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

// Click attribution writes exact per recipient revenue and is the primary source. The campaign
// level reply estimate is only used for campaigns with no click attributed revenue, so the same
// order is never counted twice.
export function attributedRevenue(
  revenueMinor: number,
  statsRevenue: number,
): { amount: number; source: AttributionSource } {
  if (revenueMinor > 0) {
    return { amount: roundMoney(revenueMinor / 100), source: 'click' };
  }
  if (statsRevenue > 0) {
    return { amount: roundMoney(statsRevenue), source: 'reply' };
  }
  return { amount: 0, source: 'none' };
}

export function toCampaignRow(r: CampaignSqlRow): CampaignRow {
  const sent = toNumber(r.sent);
  const delivered = toNumber(r.delivered);
  const replied = toNumber(r.replied);
  const uniqueClicks = toNumber(r.uniqueClicks);
  const conversions = toNumber(r.converted);
  const revenueMinor = toNumber(r.revenueMinor);
  const revenue = attributedRevenue(revenueMinor, toNumber(r.statsRevenue));
  return {
    id: r.id,
    name: r.name,
    status: r.status,
    createdAt: r.createdAt,
    startedAt: r.startedAt,
    completedAt: r.completedAt,
    totalRecipients: toNumber(r.totalRecipients),
    recipients: toNumber(r.recipients),
    sent,
    delivered,
    read: toNumber(r.read),
    replied,
    failed: toNumber(r.failed),
    replyRate: ratio(replied, sent),
    totalClicks: toNumber(r.totalClicks),
    uniqueClicks,
    clickThroughRate: ratio(uniqueClicks, delivered),
    conversions,
    conversionRate: ratio(conversions, delivered),
    attributedRevenueMinor: revenueMinor,
    attributedRevenue: revenue.amount,
    attributionSource: revenue.source,
    revenuePerMessage: sent > 0 ? roundMoney(revenue.amount / sent) : 0,
  };
}

export function campaignTotals(rows: CampaignRow[]): CampaignTotals {
  const t = rows.reduce(
    (acc, r) => ({
      sent: acc.sent + r.sent,
      delivered: acc.delivered + r.delivered,
      read: acc.read + r.read,
      replied: acc.replied + r.replied,
      totalClicks: acc.totalClicks + r.totalClicks,
      uniqueClicks: acc.uniqueClicks + r.uniqueClicks,
      conversions: acc.conversions + r.conversions,
      attributedRevenueMinor: acc.attributedRevenueMinor + r.attributedRevenueMinor,
      attributedRevenue: acc.attributedRevenue + r.attributedRevenue,
    }),
    {
      sent: 0,
      delivered: 0,
      read: 0,
      replied: 0,
      totalClicks: 0,
      uniqueClicks: 0,
      conversions: 0,
      attributedRevenueMinor: 0,
      attributedRevenue: 0,
    },
  );
  const revenue = roundMoney(t.attributedRevenue);
  return {
    count: rows.length,
    sent: t.sent,
    delivered: t.delivered,
    read: t.read,
    replied: t.replied,
    replyRate: ratio(t.replied, t.sent),
    totalClicks: t.totalClicks,
    uniqueClicks: t.uniqueClicks,
    clickThroughRate: ratio(t.uniqueClicks, t.delivered),
    conversions: t.conversions,
    conversionRate: ratio(t.conversions, t.delivered),
    attributedRevenueMinor: t.attributedRevenueMinor,
    attributedRevenue: revenue,
    revenuePerMessage: t.sent > 0 ? roundMoney(revenue / t.sent) : 0,
  };
}
