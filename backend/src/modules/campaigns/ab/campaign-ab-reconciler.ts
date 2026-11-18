import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { defaultJobOptions } from '../../../infra/queue/job-options';
import { QUEUES } from '../../../infra/queue/queue-names';
import {
  AbDecideJobData,
  abDecideJobId,
  isHoldoutReleased,
  readAbConfig,
} from './campaign-ab.types';

const PAGE = 200;
const LIVE_STATES = ['waiting', 'delayed', 'active', 'prioritized', 'waiting-children'] as const;

// Recovers A/B decisions whose delayed job vanished (Redis flush, failed job past its retries).
// Driven by the campaign scheduler cron under its distributed lock.
@Injectable()
export class CampaignAbReconciler {
  private readonly logger = new Logger(CampaignAbReconciler.name);

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(QUEUES.CAMPAIGN_AB) private readonly abQueue: Queue,
  ) {}

  // Holdout recipients of an undecided test must not be picked up by batch reconciliation.
  pendingFilter(abTest: unknown): Prisma.CampaignRecipientWhereInput {
    const config = readAbConfig(abTest);
    return config && !isHoldoutReleased(config) ? { variantKey: { not: null } } : {};
  }

  async reconcile(now = new Date()): Promise<number> {
    const campaigns = await this.prisma.campaign.findMany({
      where: {
        status: { in: ['RUNNING', 'PAUSED'] },
        deletedAt: null,
        abTest: { not: Prisma.DbNull },
      },
      select: { id: true, organizationId: true, abTest: true, winnerSelectedAt: true },
      take: PAGE,
    });
    const pending = campaigns.filter((c) => {
      const config = readAbConfig(c.abTest);
      if (!config) {
        return false;
      }
      return !c.winnerSelectedAt || (config.autoSendWinner && !isHoldoutReleased(config));
    });
    if (pending.length === 0) {
      return 0;
    }
    const jobs = await this.abQueue.getJobs([...LIVE_STATES], 0, 10_000);
    const liveIds = jobs.map((j) => j.id).filter((id): id is string => typeof id === 'string');
    let added = 0;
    for (const campaign of pending) {
      const prefix = abDecideJobId(campaign.id);
      if (liveIds.some((id) => id.startsWith(prefix))) {
        continue;
      }
      const config = readAbConfig(campaign.abTest);
      const decideAt = config?.decideAt ? Date.parse(config.decideAt) : now.getTime();
      const data: AbDecideJobData = {
        organizationId: campaign.organizationId,
        campaignId: campaign.id,
      };
      const bucket = Math.floor(now.getTime() / 60_000);
      await this.abQueue.add('decide', data, {
        ...defaultJobOptions,
        delay: Math.max(0, decideAt - now.getTime()),
        jobId: abDecideJobId(campaign.id, `reconcile-${bucket}`),
      });
      added += 1;
      this.logger.warn(`Re-enqueued A/B decision for campaign ${campaign.id}`);
    }
    return added;
  }
}
