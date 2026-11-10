import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job, UnrecoverableError } from 'bullmq';
import { QUEUES } from '../../../infra/queue/queue-names';
import { IntegrationJobData } from '../integration-events.service';
import { IntegrationEventProcessingService } from '../integration-event-processing.service';
import { IntegrationRetryableError } from '../integrations.errors';

@Processor(QUEUES.INTEGRATION, { concurrency: 5 })
export class IntegrationEventProcessor extends WorkerHost {
  private readonly logger = new Logger(IntegrationEventProcessor.name);

  constructor(private readonly processing: IntegrationEventProcessingService) {
    super();
  }

  async process(job: Job<IntegrationJobData>): Promise<{ outcome: string }> {
    try {
      const outcome = await this.processing.processEvent(job.data.eventId);
      return { outcome };
    } catch (error) {
      if (error instanceof IntegrationRetryableError) {
        this.logger.warn(
          `Integration event ${job.data.eventId} failed transiently: ${error.message}`,
        );
        throw error;
      }
      // The processing service already marked the row FAILED for terminal errors, so the job
      // must not be retried.
      throw new UnrecoverableError((error as Error).message);
    }
  }
}
