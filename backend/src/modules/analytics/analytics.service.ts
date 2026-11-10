import { Injectable } from '@nestjs/common';
import { NotFoundDomainError, ValidationDomainError } from '../../common/errors/domain.errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { CacheService } from '../../infra/redis/cache.service';
import { AnalyticsAgentsService } from './analytics-agents.service';
import { AnalyticsCampaignsService } from './analytics-campaigns.service';
import { AnalyticsOverviewService } from './analytics-overview.service';
import { assertIntervalFits, rangeCacheKey } from './analytics-range';
import {
  AgentRow,
  AnalyticsRange,
  CampaignRow,
  OverviewReport,
  ScheduledReportsSettings,
  TimeseriesBucket,
  TimeseriesInterval,
} from './analytics.types';
import { fillBuckets } from './overview.aggregation';
import { readAnalyticsSettings, writeAnalyticsSettings } from './sql/org-settings.sql';
import { messageTimeseriesSql, TimeseriesSqlRow } from './sql/timeseries.sql';

const OVERVIEW_TTL_SECONDS = 60;

// Facade used by controllers and the scheduled report cron.
@Injectable()
export class AnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
    private readonly overviewService: AnalyticsOverviewService,
    private readonly campaignsService: AnalyticsCampaignsService,
    private readonly agentsService: AnalyticsAgentsService,
  ) {}

  overview(organizationId: string, range: AnalyticsRange): Promise<OverviewReport> {
    return this.cache.remember(
      rangeCacheKey('overview', organizationId, range),
      OVERVIEW_TTL_SECONDS,
      () => this.overviewService.overview(organizationId, range),
    );
  }

  campaigns(organizationId: string, range: AnalyticsRange): Promise<CampaignRow[]> {
    return this.campaignsService.campaigns(organizationId, range);
  }

  agents(organizationId: string, range: AnalyticsRange): Promise<AgentRow[]> {
    return this.agentsService.agents(organizationId, range);
  }

  async messageTimeseries(
    organizationId: string,
    range: AnalyticsRange,
    interval: TimeseriesInterval,
  ): Promise<{ interval: TimeseriesInterval; buckets: TimeseriesBucket[] }> {
    assertIntervalFits(range, interval);
    const rows = await this.prisma.$queryRaw<TimeseriesSqlRow[]>(
      messageTimeseriesSql(organizationId, range, interval),
    );
    return { interval, buckets: fillBuckets(rows, range.from, range.to, interval) };
  }

  async getScheduledReports(organizationId: string): Promise<ScheduledReportsSettings> {
    const org = await this.prisma.organization.findFirst({
      where: { id: organizationId },
      select: { settings: true },
    });
    if (!org) {
      throw new NotFoundDomainError('Organization', organizationId);
    }
    return readAnalyticsSettings(org.settings);
  }

  async setScheduledReports(
    organizationId: string,
    value: ScheduledReportsSettings,
  ): Promise<ScheduledReportsSettings> {
    const recipients = Array.from(new Set(value.recipients));
    if (recipients.length > 0) {
      const members = await this.prisma.organizationMember.count({
        where: { organizationId, userId: { in: recipients }, status: 'ACTIVE' },
      });
      if (members !== recipients.length) {
        throw new ValidationDomainError(
          'Every recipient must be an active member of the organization',
        );
      }
    }
    const next = { weekly: value.weekly, recipients };
    await writeAnalyticsSettings(this.prisma, organizationId, next);
    return next;
  }
}
