import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Campaign, Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import {
  InvalidStateDomainError,
  NotFoundDomainError,
  ValidationDomainError,
} from '../../../common/errors/domain.errors';
import { DomainEventPublisher } from '../../../common/events/domain-event.publisher';
import { AuthPrincipal } from '../../../common/types/auth-principal';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { defaultJobOptions } from '../../../infra/queue/job-options';
import { QUEUES } from '../../../infra/queue/queue-names';
import { AuditService } from '../../audit/audit.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { BatchJobData, batchJobId } from '../campaigns.contracts';
import { CampaignsService } from '../campaigns.service';
import { computeBatchDelayMs } from '../campaign-batching';
import { CampaignStatsQueries } from '../campaign-stats.queries';
import { CampaignStatsService } from '../campaign-stats.service';
import {
  AB_WINNER_SELECTED_EVENT,
  AbDecideJobData,
  AbTestConfig,
  abDecideJobId,
  isHoldoutReleased,
  readAbConfig,
} from './campaign-ab.types';
import { VariantMetrics, computeVariantMetrics, selectWinner } from './campaign-ab-winner';

const QUEUING_RETRY_MS = 60_000;

type WinnerSource = 'auto' | 'manual';

// Runs the decision half of an A/B campaign. Every step re-reads persisted state and claims its
// transition with a conditional update, so the decide job and the manual endpoint can both be
// retried or race without selecting twice or releasing the holdout twice.
@Injectable()
export class CampaignAbService {
  private readonly logger = new Logger(CampaignAbService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly campaigns: CampaignsService,
    private readonly queries: CampaignStatsQueries,
    private readonly stats: CampaignStatsService,
    private readonly events: DomainEventPublisher,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    @InjectQueue(QUEUES.CAMPAIGN_AB) private readonly abQueue: Queue,
    @InjectQueue(QUEUES.CAMPAIGN_BATCH) private readonly batchQueue: Queue,
  ) {}

  // Called once the test cohort is fanned out. decideAt is stored so the reconciliation cron can
  // recreate a lost job with the remaining delay.
  async scheduleDecision(campaign: Campaign, now = new Date()): Promise<void> {
    const config = readAbConfig(campaign.abTest);
    if (!config) {
      return;
    }
    const delay = config.decideAfterMinutes * 60_000;
    const decideAt = new Date(now.getTime() + delay).toISOString();
    await this.prisma.$executeRaw`
      UPDATE campaigns SET "abTest" = "abTest" || jsonb_build_object('decideAt', ${decideAt}::text)
      WHERE id = ${campaign.id}::uuid AND "organizationId" = ${campaign.organizationId}::uuid
        AND NOT ("abTest" ? 'decideAt')`;
    const data: AbDecideJobData = {
      organizationId: campaign.organizationId,
      campaignId: campaign.id,
    };
    await this.abQueue.add('decide', data, {
      ...defaultJobOptions,
      delay,
      jobId: abDecideJobId(campaign.id),
    });
  }

  async decide(organizationId: string, campaignId: string): Promise<void> {
    const campaign = await this.prisma.campaign.findFirst({
      where: { id: campaignId, organizationId, deletedAt: null },
    });
    const config = readAbConfig(campaign?.abTest);
    if (!campaign || !config) {
      return;
    }
    if (campaign.status === 'QUEUING') {
      // Orchestration is still fanning out; decide once the cohort exists.
      const bucket = Math.floor(Date.now() / QUEUING_RETRY_MS);
      await this.abQueue.add('decide', { organizationId, campaignId } satisfies AbDecideJobData, {
        ...defaultJobOptions,
        delay: QUEUING_RETRY_MS,
        jobId: abDecideJobId(campaignId, `wait-${bucket}`),
      });
      return;
    }
    if (campaign.status !== 'RUNNING' && campaign.status !== 'PAUSED') {
      this.logger.log(`A/B decision skipped for campaign ${campaignId} in ${campaign.status}`);
      return;
    }
    let winnerKey = await this.currentWinnerKey(campaignId);
    if (!campaign.winnerSelectedAt || !winnerKey) {
      const metrics = await this.variantMetrics(organizationId, campaignId);
      const decision = selectWinner(metrics, config.winnerMetric);
      if (!decision) {
        return;
      }
      await this.recordWinner(campaign, config, decision.winnerKey, metrics, 'auto', {
        lowSample: decision.lowSample,
      });
      winnerKey = await this.currentWinnerKey(campaignId);
    }
    if (config.autoSendWinner && winnerKey) {
      await this.releaseHoldout(campaign);
    }
  }

  async selectManually(
    organizationId: string,
    principal: AuthPrincipal,
    campaignId: string,
    variantKey: string,
  ): Promise<{ campaignId: string; winnerKey: string; holdoutBatches: number }> {
    const campaign = await this.campaigns.findOrThrow(organizationId, campaignId);
    const config = readAbConfig(campaign.abTest);
    if (!config) {
      throw new ValidationDomainError('Campaign is not running an A/B test');
    }
    if (campaign.status !== 'RUNNING' && campaign.status !== 'PAUSED') {
      throw new InvalidStateDomainError('A winner can only be chosen while the test runs', {
        status: campaign.status,
      });
    }
    if (isHoldoutReleased(config)) {
      throw new InvalidStateDomainError('The holdout was already sent with the winner');
    }
    const metrics = await this.variantMetrics(organizationId, campaignId);
    const exists = await this.prisma.campaignVariant.count({
      where: { campaignId, key: variantKey },
    });
    if (exists === 0) {
      throw new NotFoundDomainError('CampaignVariant', variantKey);
    }
    await this.recordWinner(campaign, config, variantKey, metrics, 'manual', { override: true });
    const holdoutBatches = await this.releaseHoldout(campaign);
    await this.audit.recordFor(principal, {
      action: 'campaign.ab_winner_chosen',
      resourceType: 'campaign',
      resourceId: campaignId,
      metadata: { variantKey, holdoutBatches },
    });
    return { campaignId, winnerKey: variantKey, holdoutBatches };
  }

  async variantMetrics(organizationId: string, campaignId: string): Promise<VariantMetrics[]> {
    const breakdown = await this.queries.load(organizationId, campaignId);
    const variants = await this.prisma.campaignVariant.findMany({
      where: { campaignId },
      select: { key: true },
      orderBy: { key: 'asc' },
    });
    const byKey = new Map(breakdown.variants.map((v) => [v.key, v]));
    return variants.map((v) =>
      computeVariantMetrics(
        byKey.get(v.key) ?? {
          key: v.key,
          assigned: 0,
          sent: 0,
          delivered: 0,
          read: 0,
          clicked: 0,
          replied: 0,
          converted: 0,
          revenueMinor: 0,
        },
      ),
    );
  }

  private async currentWinnerKey(campaignId: string): Promise<string | null> {
    const winner = await this.prisma.campaignVariant.findFirst({
      where: { campaignId, isWinner: true },
      select: { key: true },
    });
    return winner?.key ?? null;
  }

  // The automatic path claims winnerSelectedAt while it is still null; the manual path may
  // override an automatic pick as long as the holdout has not been sent.
  private async recordWinner(
    campaign: Campaign,
    config: AbTestConfig,
    winnerKey: string,
    metrics: VariantMetrics[],
    source: WinnerSource,
    options: { override?: boolean; lowSample?: boolean },
  ): Promise<boolean> {
    const selectedAt = new Date();
    const claimed = await this.prisma.runInTransaction(async (tx) => {
      const claim = await tx.campaign.updateMany({
        where: {
          id: campaign.id,
          organizationId: campaign.organizationId,
          ...(options.override ? {} : { winnerSelectedAt: null }),
        },
        data: { winnerSelectedAt: selectedAt },
      });
      if (claim.count === 0) {
        return false;
      }
      await tx.campaignVariant.updateMany({
        where: { campaignId: campaign.id },
        data: { isWinner: false },
      });
      for (const metric of metrics) {
        await tx.campaignVariant.updateMany({
          where: { campaignId: campaign.id, key: metric.key },
          data: {
            isWinner: metric.key === winnerKey,
            stats: { ...metric, decidedAt: selectedAt.toISOString() } as Prisma.InputJsonObject,
          },
        });
      }
      return true;
    });
    if (!claimed) {
      return false;
    }
    const payload = {
      campaignId: campaign.id,
      winnerKey,
      metric: config.winnerMetric,
      source,
      lowSample: options.lowSample ?? false,
      variants: metrics.map((m) => ({ ...m })),
    };
    this.events.publish(AB_WINNER_SELECTED_EVENT, campaign.organizationId, payload);
    await this.notifications.notify({
      organizationId: campaign.organizationId,
      userId: campaign.createdById ?? undefined,
      type: AB_WINNER_SELECTED_EVENT,
      title: `Variant ${winnerKey} won the A/B test of "${campaign.name}"`,
      data: { campaignId: campaign.id, winnerKey, source, autoSendWinner: config.autoSendWinner },
    });
    return true;
  }

  // Marks the holdout as released, then enqueues one batch job per holdout batch. Batch jobs use
  // deterministic ids, so repeating this after a crash cannot enqueue a batch twice.
  async releaseHoldout(campaign: Campaign): Promise<number> {
    const releasedAt = new Date().toISOString();
    await this.prisma.$executeRaw`
      UPDATE campaigns
      SET "abTest" = "abTest" || jsonb_build_object('holdoutReleasedAt', ${releasedAt}::text)
      WHERE id = ${campaign.id}::uuid AND "organizationId" = ${campaign.organizationId}::uuid
        AND NOT ("abTest" ? 'holdoutReleasedAt')`;
    const batches = await this.prisma.campaignRecipient.groupBy({
      by: ['batchNumber'],
      where: { campaignId: campaign.id, status: 'PENDING', variantKey: null },
      orderBy: { batchNumber: 'asc' },
    });
    for (let index = 0; index < batches.length; index += 1) {
      const data: BatchJobData = {
        organizationId: campaign.organizationId,
        campaignId: campaign.id,
        batchNumber: batches[index].batchNumber,
        phase: 'winner',
      };
      await this.batchQueue.add('batch', data, {
        ...defaultJobOptions,
        jobId: batchJobId(campaign.id, data.batchNumber, 'winner'),
        delay: computeBatchDelayMs(index, campaign.batchSize, campaign.throttlePerSecond),
      });
    }
    if (batches.length === 0) {
      await this.stats.checkCompletion(campaign.organizationId, campaign.id);
    }
    return batches.length;
  }
}
