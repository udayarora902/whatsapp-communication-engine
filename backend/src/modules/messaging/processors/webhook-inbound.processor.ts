import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { QUEUES } from '../../../infra/queue/queue-names';
import { DispatchSummary, WebhookDispatchService } from '../webhook-dispatch.service';
import { WebhookInboundJobData } from '../webhook-jobs';

@Processor(QUEUES.WEBHOOK_INBOUND, { concurrency: 5 })
export class WebhookInboundProcessor extends WorkerHost {
  constructor(private readonly dispatcher: WebhookDispatchService) {
    super();
  }

  process(job: Pick<Job<WebhookInboundJobData>, 'data'>): Promise<DispatchSummary> {
    return this.dispatcher.dispatch(job.data);
  }
}
