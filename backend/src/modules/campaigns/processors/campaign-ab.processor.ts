import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { QUEUES } from '../../../infra/queue/queue-names';
import { AbDecideJobData, StatsJobData } from '../ab/campaign-ab.types';
import { CampaignAbService } from '../ab/campaign-ab.service';
import { CampaignStatsService } from '../campaign-stats.service';

// Two job kinds share the CAMPAIGN_AB queue: "decide" picks the A/B winner and releases the
// holdout, "stats" is the debounced recompute requested by link events. Both are idempotent.
@Processor(QUEUES.CAMPAIGN_AB)
export class CampaignAbProcessor extends WorkerHost {
  private readonly logger = new Logger(CampaignAbProcessor.name);

  constructor(
    private readonly ab: CampaignAbService,
    private readonly stats: CampaignStatsService,
  ) {
    super();
  }

  async process(job: Job<AbDecideJobData | StatsJobData>): Promise<void> {
    const { organizationId, campaignId } = job.data;
    if (job.name === 'stats') {
      await this.stats.recompute(campaignId);
      return;
    }
    if (job.name === 'decide') {
      await this.ab.decide(organizationId, campaignId);
      return;
    }
    this.logger.warn(`Unknown campaign-ab job ${job.name} for campaign ${campaignId}`);
  }
}
