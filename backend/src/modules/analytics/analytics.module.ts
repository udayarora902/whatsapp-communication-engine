import { Module } from '@nestjs/common';
import { AnalyticsAgentsService } from './analytics-agents.service';
import { AnalyticsCampaignsService } from './analytics-campaigns.service';
import { AnalyticsController } from './analytics.controller';
import { AnalyticsExportService } from './analytics-export.service';
import { AnalyticsFunnelService } from './analytics-funnel.service';
import { AnalyticsOverviewService } from './analytics-overview.service';
import { AnalyticsService } from './analytics.service';

@Module({
  controllers: [AnalyticsController],
  providers: [
    AnalyticsService,
    AnalyticsOverviewService,
    AnalyticsCampaignsService,
    AnalyticsAgentsService,
    AnalyticsExportService,
    AnalyticsFunnelService,
  ],
  exports: [AnalyticsService],
})
export class AnalyticsModule {}
