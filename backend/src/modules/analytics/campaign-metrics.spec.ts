import { buildFunnel } from './analytics-funnel.service';
import { attributedRevenue, campaignTotals, toCampaignRow } from './campaign-metrics';
import { CampaignSqlRow } from './sql/campaigns.sql';

const base: CampaignSqlRow = {
  id: 'c1',
  name: 'Sale',
  status: 'COMPLETED',
  createdAt: new Date('2026-12-01T00:00:00Z'),
  startedAt: null,
  completedAt: null,
  totalRecipients: 10,
  recipients: 10,
  sent: 10,
  delivered: 8,
  read: 5,
  replied: 2,
  failed: 2,
  clicked: 4,
  converted: 2,
  revenueMinor: BigInt(250050),
  statsRevenue: 999,
  totalClicks: 6,
  uniqueClicks: 4,
};

describe('campaign metrics', () => {
  it('prefers click attributed revenue over the reply estimate', () => {
    expect(attributedRevenue(12345, 500)).toEqual({ amount: 123.45, source: 'click' });
    expect(attributedRevenue(0, 500)).toEqual({ amount: 500, source: 'reply' });
    expect(attributedRevenue(0, 0)).toEqual({ amount: 0, source: 'none' });
  });

  it('derives click and conversion rates from delivered recipients', () => {
    const row = toCampaignRow(base);
    expect(row).toMatchObject({
      totalClicks: 6,
      uniqueClicks: 4,
      clickThroughRate: 0.5,
      conversions: 2,
      conversionRate: 0.25,
      attributedRevenueMinor: 250050,
      attributedRevenue: 2500.5,
      attributionSource: 'click',
      revenuePerMessage: 250.05,
      replyRate: 0.2,
    });
  });

  it('sums totals across campaigns', () => {
    const rows = [toCampaignRow(base), toCampaignRow({ ...base, id: 'c2', revenueMinor: 0 })];
    const totals = campaignTotals(rows);
    expect(totals).toMatchObject({
      count: 2,
      sent: 20,
      uniqueClicks: 8,
      clickThroughRate: 0.5,
      attributedRevenueMinor: 250050,
      attributedRevenue: 3499.5,
      revenuePerMessage: 174.98,
    });
    expect(campaignTotals([]).revenuePerMessage).toBe(0);
  });

  it('builds funnel counts and rates and survives empty data', () => {
    const funnel = buildFunnel(
      { sent: 10, delivered: 8, read: 4, clicked: 2, converted: 1, revenueMinor: 500 },
      'c1',
      null,
    );
    expect(funnel.rates).toEqual({
      deliveryRate: 0.8,
      readRate: 0.5,
      clickThroughRate: 0.25,
      conversionRate: 0.125,
      clickToConversionRate: 0.5,
    });
    expect(buildFunnel(undefined, null, null).rates.deliveryRate).toBe(0);
  });
});
