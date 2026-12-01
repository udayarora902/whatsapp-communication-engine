import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { ActorType, CampaignRecipient, CampaignStatus } from '@prisma/client';
import { Job, Queue } from 'bullmq';
import { DomainError } from '../../../common/errors/domain.errors';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { defaultJobOptions } from '../../../infra/queue/job-options';
import { QUEUES } from '../../../infra/queue/queue-names';
import { MessagingService } from '../../messaging/messaging.service';
import { BatchJobData, PAUSED_BATCH_RETRY_DELAY_MS, batchJobId } from '../campaigns.contracts';
import { computeSendIntervalMs, sleep } from '../campaign-batching';
import { SKIP_REASONS } from '../campaign-exclusions';
import { CampaignMessageService } from '../campaign-message.service';
import { CampaignLinkTrackingService } from '../campaign-link-tracking.service';
import { CampaignStatsService } from '../campaign-stats.service';
import {
  CampaignVariantContentService,
  RecipientSendPlan,
} from '../ab/campaign-variant-content.service';

// How many sends happen between two status re-checks inside a long batch.
const STATUS_CHECK_EVERY = 25;

// Sends one batch of PENDING recipients through MessagingService. Idempotent: only PENDING rows
// are touched and the messaging idempotency key is derived from campaign and contact.
@Processor(QUEUES.CAMPAIGN_BATCH)
export class CampaignBatchProcessor extends WorkerHost {
  private readonly logger = new Logger(CampaignBatchProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly messaging: MessagingService,
    private readonly messages: CampaignMessageService,
    private readonly stats: CampaignStatsService,
    private readonly content: CampaignVariantContentService,
    private readonly linkTracking: CampaignLinkTrackingService,
    @InjectQueue(QUEUES.CAMPAIGN_BATCH) private readonly queue: Queue,
  ) {
    super();
  }

  async process(job: Job<BatchJobData>): Promise<void> {
    const { organizationId, campaignId, batchNumber } = job.data;
    const campaign = await this.prisma.campaign.findFirst({
      where: { id: campaignId, organizationId, deletedAt: null },
      include: { channel: true, template: true },
    });
    if (!campaign) {
      this.logger.warn(`Batch ${batchNumber} skipped, campaign ${campaignId} not found`);
      return;
    }
    if (!(await this.gate(campaign.status, job.data))) {
      return;
    }
    const context = await this.content.prepare(campaign);
    const recipients = await this.prisma.campaignRecipient.findMany({
      where: { campaignId, batchNumber, status: 'PENDING', ...context.recipientFilter },
      orderBy: { createdAt: 'asc' },
    });
    const plans = await context.plan(recipients);
    const interval = computeSendIntervalMs(campaign.throttlePerSecond);
    for (let index = 0; index < recipients.length; index += 1) {
      if (index > 0 && index % STATUS_CHECK_EVERY === 0) {
        const status = await this.currentStatus(campaignId);
        if (status !== 'RUNNING' && status !== 'QUEUING') {
          await this.gate(status, job.data);
          await this.stats.recompute(campaignId);
          return;
        }
      }
      const plan = plans.get(recipients[index].id);
      if (plan) {
        await this.sendOne(plan, recipients[index]);
      }
      if (index < recipients.length - 1) {
        await sleep(interval);
      }
    }
    await this.stats.recompute(campaignId);
    await this.stats.checkCompletion(organizationId, campaignId);
  }

  // Decides whether the batch may send now. Paused and still queuing campaigns come back later,
  // cancelled or failed ones skip their pending recipients so the stats close out.
  private async gate(status: CampaignStatus | undefined, data: BatchJobData): Promise<boolean> {
    switch (status) {
      case 'RUNNING':
        return true;
      case 'QUEUING':
        return true;
      case 'PAUSED':
        await this.requeue(data, PAUSED_BATCH_RETRY_DELAY_MS, 'wait');
        return false;
      case 'CANCELLED':
      case 'FAILED':
        await this.prisma.campaignRecipient.updateMany({
          where: { campaignId: data.campaignId, status: 'PENDING' },
          data: { status: 'SKIPPED', skippedReason: SKIP_REASONS.CANCELLED },
        });
        await this.stats.recompute(data.campaignId);
        return false;
      default:
        this.logger.warn(
          `Batch ${data.batchNumber} of campaign ${data.campaignId} ignored in status ${status}`,
        );
        return false;
    }
  }

  private async requeue(data: BatchJobData, delay: number, label: string): Promise<void> {
    const requeueCount = (data.requeueCount ?? 0) + 1;
    await this.queue.add(
      'batch',
      { ...data, requeueCount },
      {
        ...defaultJobOptions,
        delay,
        jobId: batchJobId(
          data.campaignId,
          data.batchNumber,
          `${data.phase ? `${data.phase}-` : ''}${label}-${requeueCount}`,
        ),
      },
    );
    this.logger.log(
      `Batch ${data.batchNumber} of campaign ${data.campaignId} re-enqueued in ${delay}ms`,
    );
  }

  private async currentStatus(campaignId: string): Promise<CampaignStatus | undefined> {
    const row = await this.prisma.campaign.findUnique({
      where: { id: campaignId },
      select: { status: true },
    });
    return row?.status;
  }

  private async sendOne(plan: RecipientSendPlan, recipient: CampaignRecipient): Promise<void> {
    const { campaign } = plan;
    try {
      // Building the input can reject (for example a missing template), which is final per recipient.
      const built = this.messages.buildSendInput(
        campaign,
        {
          contactId: recipient.contactId,
          phoneE164: recipient.phoneE164,
          variables: plan.variables,
        },
        {
          idempotencyKey: `campaign:${campaign.id}:${recipient.contactId}`,
          senderType: ActorType.SYSTEM,
          mediaUrl: plan.mediaUrl,
          cardMediaUrls: plan.cardMediaUrls,
        },
      );
      const input = campaign.trackLinks
        ? await this.linkTracking.apply(built, {
            organizationId: campaign.organizationId,
            campaignId: campaign.id,
            contactId: recipient.contactId,
            variantKey: plan.variantKey ?? undefined,
          })
        : built;
      const message = await this.messaging.enqueue(input);
      await this.prisma.campaignRecipient.updateMany({
        where: { id: recipient.id, status: 'PENDING' },
        data: {
          status: 'QUEUED',
          messageId: message.id,
          queuedAt: new Date(),
          attemptCount: { increment: 1 },
        },
      });
    } catch (error) {
      if (error instanceof DomainError) {
        // Business rejections (consent, invalid template, limits) are final for this recipient.
        await this.prisma.campaignRecipient.updateMany({
          where: { id: recipient.id, status: 'PENDING' },
          data: {
            status: 'FAILED',
            errorCode: error.code.slice(0, 64),
            errorMessage: error.message.slice(0, 500),
            failedAt: new Date(),
            attemptCount: { increment: 1 },
          },
        });
        return;
      }
      // Infrastructure errors bubble up so BullMQ retries the whole batch; already QUEUED rows are skipped.
      throw error;
    }
  }
}
