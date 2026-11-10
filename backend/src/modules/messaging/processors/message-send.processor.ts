import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { QUEUES } from '../../../infra/queue/queue-names';
import { MessageSendJobData } from '../messaging.service';
import { OutboundSendHandler } from '../outbound-send.handler';

@Processor(QUEUES.MESSAGE_SEND, { concurrency: 10 })
export class MessageSendProcessor extends WorkerHost {
  constructor(private readonly handler: OutboundSendHandler) {
    super();
  }

  process(job: Job<MessageSendJobData>, token?: string): Promise<void> {
    return this.handler.handle(job, token);
  }
}
