import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AnalyticsRange, CampaignRow } from './analytics.types';
import { ratio, toNumber } from './overview.aggregation';
import { CampaignSqlRow, campaignTableSql } from './sql/campaigns.sql';

@Injectable()
export class AnalyticsCampaignsService {
  constructor(private readonly prisma: PrismaService) {}

  async campaigns(organizationId: string, range: AnalyticsRange): Promise<CampaignRow[]> {
    const rows = await this.prisma.$queryRaw<CampaignSqlRow[]>(
      campaignTableSql(organizationId, range),
    );
    return rows.map((r) => {
      const sent = toNumber(r.sent);
      const replied = toNumber(r.replied);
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
        delivered: toNumber(r.delivered),
        read: toNumber(r.read),
        replied,
        failed: toNumber(r.failed),
        replyRate: ratio(replied, sent),
        attributedRevenue: toNumber(r.attributedRevenue),
      };
    });
  }
}
