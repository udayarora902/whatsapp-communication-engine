import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Campaign } from '@prisma/client';
import { Job, Queue } from 'bullmq';
import { DomainError } from '../../../common/errors/domain.errors';
import { DomainEventPublisher } from '../../../common/events/domain-event.publisher';
import { EVENTS } from '../../../common/events/event-names';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { defaultJobOptions } from '../../../infra/queue/job-options';
import { QUEUES } from '../../../infra/queue/queue-names';
import { DistributedLockService } from '../../../infra/redis/distributed-lock.service';
import { UsageService } from '../../billing/usage.service';
import { NotificationsService } from '../../notifications/notifications.service';
import {
  BatchJobData,
  CampaignAudience,
  OrchestrationJobData,
  batchJobId,
} from '../campaigns.contracts';
import { CampaignAudienceService } from '../campaign-audience.service';
import { computeBatchDelayMs } from '../campaign-batching';
import { CampaignLifecycleService } from '../campaign-lifecycle.service';
import { CampaignStatsService } from '../campaign-stats.service';
import { CampaignAbConfigService } from '../ab/campaign-ab-config.service';
import { CampaignAbService } from '../ab/campaign-ab.service';

const ORCHESTRATION_LOCK_TTL_MS = 10 * 60 * 1000;

// Resolves the audience of a QUEUING campaign into campaign_recipients rows and fans out one
// CAMPAIGN_BATCH job per batch. Idempotent: recipients use skipDuplicates and batch jobs use
// deterministic ids, so a retried orchestration never duplicates rows or sends.
@Processor(QUEUES.CAMPAIGN_ORCHESTRATION)
export class CampaignOrchestrationProcessor extends WorkerHost {
  private readonly logger = new Logger(CampaignOrchestrationProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly locks: DistributedLockService,
    private readonly audience: CampaignAudienceService,
    private readonly lifecycle: CampaignLifecycleService,
    private readonly stats: CampaignStatsService,
    private readonly usage: UsageService,
    private readonly notifications: NotificationsService,
    private readonly events: DomainEventPublisher,
    private readonly abConfig: CampaignAbConfigService,
    private readonly ab: CampaignAbService,
    @InjectQueue(QUEUES.CAMPAIGN_BATCH) private readonly batchQueue: Queue,
  ) {
    super();
  }

  async process(job: Job<OrchestrationJobData>): Promise<void> {
    const { organizationId, campaignId } = job.data;
    const lock = await this.locks.acquire(
      `campaign:${campaignId}:orchestration`,
      ORCHESTRATION_LOCK_TTL_MS,
    );
    if (!lock) {
      this.logger.warn(`Orchestration for campaign ${campaignId} is already running elsewhere`);
      return;
    }
    try {
      await this.run(organizationId, campaignId);
    } finally {
      await lock.release();
    }
  }

  private async run(organizationId: string, campaignId: string): Promise<void> {
    const campaign = await this.prisma.campaign.findFirst({
      where: { id: campaignId, organizationId, deletedAt: null },
    });
    if (!campaign || campaign.status !== 'QUEUING') {
      this.logger.log(
        `Skipping orchestration for campaign ${campaignId} in status ${campaign?.status ?? 'missing'}`,
      );
      return;
    }
    const outcome = await this.fanOut(campaign);
    if (outcome === 'aborted') {
      return;
    }
    const [totalRecipients, pending] = await Promise.all([
      this.prisma.campaignRecipient.count({ where: { campaignId } }),
      this.prisma.campaignRecipient.count({ where: { campaignId, status: 'PENDING' } }),
    ]);
    if (pending === 0) {
      const completed = await this.lifecycle.systemTransition(
        organizationId,
        campaignId,
        'QUEUING',
        'COMPLETED',
        {
          totalRecipients,
          startedAt: new Date(),
        },
      );
      if (completed) {
        const stats = await this.stats.recompute(campaignId);
        this.events.publish(EVENTS.CAMPAIGN_COMPLETED, organizationId, {
          campaignId,
          stats: { ...stats },
        });
      }
      return;
    }
    const started = await this.lifecycle.systemTransition(
      organizationId,
      campaignId,
      'QUEUING',
      'RUNNING',
      {
        totalRecipients,
      },
    );
    if (!started) {
      return;
    }
    await this.stats.recompute(campaignId);
    await this.ab.scheduleDecision(campaign);
    this.events.publish(EVENTS.CAMPAIGN_STARTED, organizationId, { campaignId, totalRecipients });
    await this.notifications.notify({
      organizationId,
      userId: campaign.createdById ?? undefined,
      type: 'campaign.started',
      title: `Campaign "${campaign.name}" started`,
      data: { campaignId, totalRecipients },
    });
    // Small audiences may finish all batches before this point, so the completion check runs once here.
    await this.stats.checkCompletion(organizationId, campaignId);
  }

  private async fanOut(campaign: Campaign): Promise<'done' | 'aborted'> {
    const audience = (campaign.audience ?? {}) as CampaignAudience;
    const abPlan = await this.abConfig.loadAssignmentPlan(campaign);
    let batchNumber = 0;
    try {
      for await (const contactIds of this.audience.iterate(
        campaign.organizationId,
        audience,
        campaign.batchSize,
      )) {
        if (contactIds.length === 0) {
          continue;
        }
        if (!(await this.stillQueuing(campaign))) {
          this.logger.log(
            `Campaign ${campaign.id} left QUEUING during orchestration, stopping fan out`,
          );
          return 'aborted';
        }
        const result = await this.audience.materializeBatch(
          campaign,
          contactIds,
          batchNumber,
          abPlan,
        );
        if (result.eligible > 0) {
          await this.usage.assertWithinLimit(
            campaign.organizationId,
            'MESSAGES_SENT',
            result.eligible,
          );
        }
        if (result.sendable > 0) {
          await this.enqueueBatch(campaign, batchNumber);
        }
        batchNumber += 1;
      }
      return 'done';
    } catch (error) {
      if (error instanceof DomainError) {
        await this.lifecycle.systemTransition(
          campaign.organizationId,
          campaign.id,
          'QUEUING',
          'FAILED',
          {},
          {
            reason: error.code,
            message: error.message,
          },
        );
        this.logger.warn(`Campaign ${campaign.id} failed during orchestration: ${error.code}`);
        return 'aborted';
      }
      throw error;
    }
  }

  private async stillQueuing(campaign: Campaign): Promise<boolean> {
    const current = await this.prisma.campaign.findUnique({
      where: { id: campaign.id },
      select: { status: true },
    });
    return current?.status === 'QUEUING';
  }

  private async enqueueBatch(campaign: Campaign, batchNumber: number): Promise<void> {
    const data: BatchJobData = {
      organizationId: campaign.organizationId,
      campaignId: campaign.id,
      batchNumber,
    };
    await this.batchQueue.add('batch', data, {
      ...defaultJobOptions,
      jobId: batchJobId(campaign.id, batchNumber),
      delay: computeBatchDelayMs(batchNumber, campaign.batchSize, campaign.throttlePerSecond),
    });
  }
}
