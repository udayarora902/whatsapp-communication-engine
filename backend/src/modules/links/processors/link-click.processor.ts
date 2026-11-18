import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job, UnrecoverableError } from 'bullmq';
import { QUEUES } from '../../../infra/queue/queue-names';
import { LinkClickJobData } from '../links.constants';
import { ClickOutcome, LinkClickRecorderService } from '../services/link-click-recorder.service';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Processor(QUEUES.LINK_CLICK, { concurrency: 20 })
export class LinkClickProcessor extends WorkerHost {
  private readonly logger = new Logger(LinkClickProcessor.name);

  constructor(private readonly recorder: LinkClickRecorderService) {
    super();
  }

  async process(job: Job<LinkClickJobData>): Promise<{ outcome: ClickOutcome }> {
    const data = job.data;
    if (!data || !UUID_PATTERN.test(data.clickId) || Number.isNaN(Date.parse(data.clickedAt))) {
      throw new UnrecoverableError('Malformed link click job');
    }
    const outcome = await this.recorder.record(data);
    if (outcome === 'unknown_link') {
      this.logger.debug(`Click for unknown link ${data.code} ignored`);
    }
    return { outcome };
  }
}
