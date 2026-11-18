import { Body, Controller, Get, Put, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { CurrentOrganizationId } from '../../common/decorators/current-principal.decorator';
import { AllowApiKey, RequirePermissions } from '../../common/decorators/permissions.decorator';
import { PERMISSIONS } from '../rbac/permissions.catalog';
import { AnalyticsExportService } from './analytics-export.service';
import { AnalyticsFunnelService } from './analytics-funnel.service';
import { parseRange } from './analytics-range';
import { AnalyticsService } from './analytics.service';
import {
  AnalyticsRangeQueryDto,
  ExportQueryDto,
  FunnelQueryDto,
  ScheduledReportsDto,
  TimeseriesQueryDto,
} from './dto/analytics.dto';

@ApiTags('analytics')
@ApiBearerAuth()
@Controller('v1/analytics')
@RequirePermissions(PERMISSIONS.ANALYTICS_READ)
export class AnalyticsController {
  constructor(
    private readonly analytics: AnalyticsService,
    private readonly exporter: AnalyticsExportService,
    private readonly funnels: AnalyticsFunnelService,
  ) {}

  @Get('overview')
  @AllowApiKey()
  @ApiOperation({ summary: 'Cross-domain overview for a time range (cached 60 seconds)' })
  overview(
    @CurrentOrganizationId() organizationId: string,
    @Query() query: AnalyticsRangeQueryDto,
  ) {
    return this.analytics.overview(organizationId, parseRange(query));
  }

  @Get('campaigns')
  campaigns(
    @CurrentOrganizationId() organizationId: string,
    @Query() query: AnalyticsRangeQueryDto,
  ) {
    return this.analytics.campaigns(organizationId, parseRange(query));
  }

  @Get('funnel')
  @ApiOperation({ summary: 'Sent, delivered, read, clicked and converted counts with rates' })
  funnel(@CurrentOrganizationId() organizationId: string, @Query() query: FunnelQueryDto) {
    return this.funnels.funnel(organizationId, parseRange(query), query.campaignId);
  }

  @Get('agents')
  agents(@CurrentOrganizationId() organizationId: string, @Query() query: AnalyticsRangeQueryDto) {
    return this.analytics.agents(organizationId, parseRange(query));
  }

  @Get('messages/timeseries')
  timeseries(@CurrentOrganizationId() organizationId: string, @Query() query: TimeseriesQueryDto) {
    return this.analytics.messageTimeseries(organizationId, parseRange(query), query.interval);
  }

  @Get('export')
  @RequirePermissions(PERMISSIONS.ANALYTICS_EXPORT)
  async export(
    @CurrentOrganizationId() organizationId: string,
    @Query() query: ExportQueryDto,
    @Res() res: Response,
  ): Promise<void> {
    const { filename, content } = await this.exporter.exportCsv(
      organizationId,
      query.report,
      parseRange(query),
    );
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', `attachment; filename="${filename}"`);
    res.status(200).send(content);
  }

  @Get('scheduled-reports')
  scheduledReports(@CurrentOrganizationId() organizationId: string) {
    return this.analytics.getScheduledReports(organizationId);
  }

  @Put('scheduled-reports')
  @RequirePermissions(PERMISSIONS.ANALYTICS_READ, PERMISSIONS.ANALYTICS_EXPORT)
  updateScheduledReports(
    @CurrentOrganizationId() organizationId: string,
    @Body() dto: ScheduledReportsDto,
  ) {
    return this.analytics.setScheduledReports(organizationId, dto);
  }
}
