import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { DistributedLockService } from '../../infra/redis/distributed-lock.service';
import { NotificationsService } from '../notifications/notifications.service';
import { lastFullWeek } from './analytics-range';
import { AnalyticsService } from './analytics.service';
import { OverviewReport } from './analytics.types';
import { readAnalyticsSettings } from './sql/org-settings.sql';

const BATCH = 100;
const LOCK_TTL_MS = 30 * 60 * 1000;

export function summarizeOverview(report: OverviewReport): string {
  return [
    `New contacts: ${report.contacts.new}`,
    `Conversations: ${report.conversations.total} (${report.conversations.resolved} resolved)`,
    `Messages: ${report.messages.inbound} in, ${report.messages.outbound} out`,
    `Delivery rate: ${Math.round(report.messages.deliveryRate * 100)}%`,
    `Campaigns: ${report.campaigns.count}, reply rate ${Math.round(report.campaigns.replyRate * 100)}%`,
    `AI runs: ${report.ai.runs}`,
  ].join('. ');
}

@Injectable()
export class ScheduledReportsCron {
  private readonly logger = new Logger(ScheduledReportsCron.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly locks: DistributedLockService,
    private readonly analytics: AnalyticsService,
    private readonly notifications: NotificationsService,
  ) {}

  @Cron('0 8 * * 1', { name: 'analytics-weekly-report', timeZone: 'UTC' })
  async runWeekly(now = new Date()): Promise<number> {
    const handle = await this.locks.acquire('analytics:weekly-report', LOCK_TTL_MS);
    if (!handle) {
      return 0;
    }
    let sent = 0;
    try {
      const range = lastFullWeek(now);
      let cursor: string | undefined;
      for (;;) {
        // Only organizations that opted in are loaded, using a JSON path filter on settings.
        const orgs = await this.prisma.organization.findMany({
          where: {
            isActive: true,
            deletedAt: null,
            settings: {
              path: ['analytics', 'weekly'],
              equals: true,
            } as Prisma.JsonFilter<'Organization'>,
          },
          select: { id: true, settings: true },
          orderBy: { id: 'asc' },
          take: BATCH,
          ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
        });
        for (const org of orgs) {
          try {
            sent += await this.sendForOrganization(org.id, org.settings, range);
          } catch (error) {
            this.logger.error(`Weekly report failed for ${org.id}: ${(error as Error).message}`);
          }
        }
        if (orgs.length < BATCH) {
          break;
        }
        cursor = orgs[orgs.length - 1].id;
      }
    } finally {
      await handle.release();
    }
    return sent;
  }

  private async sendForOrganization(
    organizationId: string,
    settings: Prisma.JsonValue,
    range: { from: Date; to: Date },
  ): Promise<number> {
    const config = readAnalyticsSettings(settings);
    if (!config.weekly || config.recipients.length === 0) {
      return 0;
    }
    const report = await this.analytics.overview(organizationId, range);
    const members = await this.prisma.organizationMember.findMany({
      where: { organizationId, userId: { in: config.recipients }, status: 'ACTIVE' },
      select: { userId: true },
    });
    const period = `${range.from.toISOString().slice(0, 10)} to ${range.to.toISOString().slice(0, 10)}`;
    for (const member of members) {
      await this.notifications.notify({
        organizationId,
        userId: member.userId,
        type: 'analytics.weekly_report',
        title: `Weekly report ${period}`,
        body: summarizeOverview(report),
        data: { email: true, from: range.from.toISOString(), to: range.to.toISOString() },
      });
    }
    return members.length;
  }
}
