import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Queue } from 'bullmq';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { defaultJobOptions } from '../../infra/queue/job-options';
import { QUEUES } from '../../infra/queue/queue-names';
import { DistributedLockService } from '../../infra/redis/distributed-lock.service';
import { BatchJobData, STALE_PENDING_RECIPIENT_MS, batchJobId } from './campaigns.contracts';
import { PlanLimitExceededError } from '../billing/billing.errors';
import { NotificationsService } from '../notifications/notifications.service';
import { CampaignLifecycleService } from './campaign-lifecycle.service';
import { CampaignStatsService } from './campaign-stats.service';
import { CampaignAbReconciler } from './ab/campaign-ab-reconciler';

const LOCK_TTL_MS = 55_000;
const SCHEDULED_PAGE = 100;
const RUNNING_PAGE = 200;
const RECENTLY_COMPLETED_MS = 48 * 60 * 60 * 1000;
const LIVE_JOB_STATES = [
  'waiting',
  'delayed',
  'active',
  'prioritized',
  'waiting-children',
] as const;

// Minute cron for campaigns. Each task takes its own distributed lock so worker replicas never
// run the same sweep twice. Scheduled campaigns are promoted, running ones have their stats
// refreshed and stale batches are re-enqueued when their jobs vanished from the queue.
@Injectable()
export class CampaignSchedulerCron {
  private readonly logger = new Logger(CampaignSchedulerCron.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly locks: DistributedLockService,
    private readonly lifecycle: CampaignLifecycleService,
    private readonly stats: CampaignStatsService,
    private readonly abReconciler: CampaignAbReconciler,
    private readonly notifications: NotificationsService,
    @InjectQueue(QUEUES.CAMPAIGN_BATCH) private readonly batchQueue: Queue,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async promoteScheduled(): Promise<void> {
    await this.underLock('campaigns:scheduler', async () => {
      const due = await this.prisma.campaign.findMany({
        where: { status: 'SCHEDULED', scheduledAt: { lte: new Date() }, deletedAt: null },
        select: { id: true, organizationId: true },
        orderBy: { scheduledAt: 'asc' },
        take: SCHEDULED_PAGE,
      });
      for (const campaign of due) {
        if (await this.promote(campaign)) {
          this.logger.log(`Scheduled campaign ${campaign.id} promoted to QUEUING`);
        }
      }
    });
  }

  // A scheduled campaign over the monthly plan limit goes back to DRAFT with an in-app notice
  // instead of retrying every minute.
  private async promote(campaign: { id: string; organizationId: string }): Promise<boolean> {
    try {
      return await this.lifecycle.startScheduled(campaign.organizationId, campaign.id);
    } catch (error) {
      if (!(error instanceof PlanLimitExceededError)) {
        throw error;
      }
      const moved = await this.lifecycle.systemTransition(
        campaign.organizationId,
        campaign.id,
        'SCHEDULED',
        'DRAFT',
        {},
        { reason: 'plan_limit' },
      );
      if (moved) {
        await this.notifications.notify({
          organizationId: campaign.organizationId,
          type: 'billing.campaign_limit_reached',
          title: 'A scheduled campaign was not started',
          body: 'The monthly campaign limit of your plan has been reached. Upgrade to send it.',
          data: { campaignId: campaign.id },
        });
      }
      return false;
    }
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async refreshStats(): Promise<void> {
    await this.underLock('campaigns:stats-refresh', async () => {
      const campaigns = await this.prisma.campaign.findMany({
        where: {
          deletedAt: null,
          OR: [
            { status: 'RUNNING' },
            {
              status: 'COMPLETED',
              completedAt: { gte: new Date(Date.now() - RECENTLY_COMPLETED_MS) },
            },
          ],
        },
        select: { id: true, organizationId: true, status: true },
        take: RUNNING_PAGE,
      });
      for (const campaign of campaigns) {
        await this.stats.recompute(campaign.id);
        if (campaign.status === 'RUNNING') {
          await this.stats.checkCompletion(campaign.organizationId, campaign.id);
        }
      }
    });
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async reconcileStaleBatches(): Promise<void> {
    await this.underLock('campaigns:reconcile', async () => {
      const running = await this.prisma.campaign.findMany({
        where: { status: 'RUNNING', deletedAt: null },
        select: { id: true, organizationId: true, abTest: true },
        take: RUNNING_PAGE,
      });
      if (running.length === 0) {
        return;
      }
      const liveJobIds = await this.liveBatchJobIds();
      const staleBefore = new Date(Date.now() - STALE_PENDING_RECIPIENT_MS);
      for (const campaign of running) {
        // A/B holdout rows wait for the winner on purpose and are not stale until released.
        const batches = await this.prisma.campaignRecipient.groupBy({
          by: ['batchNumber'],
          where: {
            campaignId: campaign.id,
            status: 'PENDING',
            createdAt: { lt: staleBefore },
            ...this.abReconciler.pendingFilter(campaign.abTest),
          },
        });
        for (const batch of batches) {
          const prefix = batchJobId(campaign.id, batch.batchNumber);
          const hasLiveJob = Array.from(liveJobIds).some(
            (id) => id === prefix || id.startsWith(`${prefix}-`),
          );
          if (!hasLiveJob) {
            await this.reenqueue(campaign, batch.batchNumber);
          }
        }
      }
    });
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async reconcileAbDecisions(): Promise<void> {
    await this.underLock('campaigns:ab-reconcile', () => this.abReconciler.reconcile());
  }

  private async liveBatchJobIds(): Promise<Set<string>> {
    const jobs = await this.batchQueue.getJobs([...LIVE_JOB_STATES], 0, 10_000);
    return new Set(jobs.map((job) => job.id).filter((id): id is string => typeof id === 'string'));
  }

  private async reenqueue(
    campaign: { id: string; organizationId: string },
    batchNumber: number,
  ): Promise<void> {
    const data: BatchJobData = {
      organizationId: campaign.organizationId,
      campaignId: campaign.id,
      batchNumber,
    };
    const bucket = Math.floor(Date.now() / 60_000);
    await this.batchQueue.add('batch', data, {
      ...defaultJobOptions,
      jobId: batchJobId(campaign.id, batchNumber, `reconcile-${bucket}`),
    });
    this.logger.warn(`Re-enqueued stale batch ${batchNumber} of campaign ${campaign.id}`);
  }

  private async underLock(name: string, fn: () => Promise<unknown>): Promise<void> {
    const lock = await this.locks.acquire(name, LOCK_TTL_MS);
    if (!lock) {
      return;
    }
    try {
      await fn();
    } catch (error) {
      this.logger.error(`Cron ${name} failed: ${(error as Error).message}`);
    } finally {
      await lock.release();
    }
  }
}
