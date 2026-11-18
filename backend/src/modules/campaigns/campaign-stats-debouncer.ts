import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';
import { defaultJobOptions } from '../../infra/queue/job-options';
import { QUEUES } from '../../infra/queue/queue-names';
import { RedisService } from '../../infra/redis/redis.service';
import { StatsJobData, statsJobId } from './ab/campaign-ab.types';

export const STATS_DEBOUNCE_SECONDS = 10;

// Click and conversion events can arrive in bursts of thousands. The first event in a window takes
// a short Redis key and schedules one delayed recompute at the end of the window, so a campaign is
// recomputed at most once per window while the last event of the window is still included.
@Injectable()
export class CampaignStatsDebouncer {
  constructor(
    private readonly redis: RedisService,
    @InjectQueue(QUEUES.CAMPAIGN_AB) private readonly queue: Queue,
  ) {}

  async schedule(organizationId: string, campaignId: string, now = Date.now()): Promise<boolean> {
    const key = this.redis.key('campaign-stats-debounce', campaignId);
    const acquired = await this.redis.client.set(key, '1', 'EX', STATS_DEBOUNCE_SECONDS, 'NX');
    if (acquired !== 'OK') {
      return false;
    }
    const data: StatsJobData = { organizationId, campaignId };
    const bucket = Math.floor(now / (STATS_DEBOUNCE_SECONDS * 1000));
    await this.queue.add('stats', data, {
      ...defaultJobOptions,
      delay: STATS_DEBOUNCE_SECONDS * 1000,
      jobId: statsJobId(campaignId, bucket),
    });
    return true;
  }
}
