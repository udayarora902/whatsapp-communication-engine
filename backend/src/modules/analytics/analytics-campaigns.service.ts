import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AnalyticsRange, CampaignRow } from './analytics.types';
import { toCampaignRow } from './campaign-metrics';
import { CampaignSqlRow, campaignTableSql } from './sql/campaigns.sql';

@Injectable()
export class AnalyticsCampaignsService {
  constructor(private readonly prisma: PrismaService) {}

  async campaigns(organizationId: string, range: AnalyticsRange): Promise<CampaignRow[]> {
    const rows = await this.prisma.$queryRaw<CampaignSqlRow[]>(
      campaignTableSql(organizationId, range),
    );
    return rows.map(toCampaignRow);
  }
}
