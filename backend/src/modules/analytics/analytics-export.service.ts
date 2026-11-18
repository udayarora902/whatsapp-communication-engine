import { Injectable } from '@nestjs/common';
import { AnalyticsRange } from './analytics.types';
import { AnalyticsService } from './analytics.service';
import { flattenReport, toCsv } from './csv';

export const CAMPAIGN_CSV_HEADERS = [
  'id',
  'name',
  'status',
  'createdAt',
  'startedAt',
  'completedAt',
  'totalRecipients',
  'recipients',
  'sent',
  'delivered',
  'read',
  'replied',
  'failed',
  'replyRate',
  'attributedRevenue',
  'totalClicks',
  'uniqueClicks',
  'clickThroughRate',
  'conversions',
  'conversionRate',
  'attributedRevenueMinor',
  'attributionSource',
  'revenuePerMessage',
];
export const AGENT_CSV_HEADERS = [
  'userId',
  'name',
  'assigned',
  'resolved',
  'avgFirstResponseSeconds',
];
export const OVERVIEW_CSV_HEADERS = ['metric', 'value'];

@Injectable()
export class AnalyticsExportService {
  constructor(private readonly analytics: AnalyticsService) {}

  async exportCsv(
    organizationId: string,
    report: 'overview' | 'campaigns' | 'agents',
    range: AnalyticsRange,
  ): Promise<{ filename: string; content: string }> {
    const stamp = range.to.toISOString().slice(0, 10);
    if (report === 'campaigns') {
      const rows = await this.analytics.campaigns(organizationId, range);
      return {
        filename: `campaigns-${stamp}.csv`,
        content: toCsv(
          CAMPAIGN_CSV_HEADERS,
          rows.map((r) => CAMPAIGN_CSV_HEADERS.map((h) => r[h as keyof typeof r])),
        ),
      };
    }
    if (report === 'agents') {
      const rows = await this.analytics.agents(organizationId, range);
      return {
        filename: `agents-${stamp}.csv`,
        content: toCsv(
          AGENT_CSV_HEADERS,
          rows.map((r) => AGENT_CSV_HEADERS.map((h) => r[h as keyof typeof r])),
        ),
      };
    }
    const overview = await this.analytics.overview(organizationId, range);
    return {
      filename: `overview-${stamp}.csv`,
      content: toCsv(OVERVIEW_CSV_HEADERS, flattenReport(overview)),
    };
  }
}
