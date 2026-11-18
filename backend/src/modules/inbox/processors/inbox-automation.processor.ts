import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job, UnrecoverableError } from 'bullmq';
import { QUEUES } from '../../../infra/queue/queue-names';
import { CSAT_JOB_NAME } from '../csat';
import { CsatJobData, CsatJobOutcome, CsatSurveyService } from '../csat-survey.service';

@Processor(QUEUES.INBOX_AUTOMATION, { concurrency: 4 })
export class InboxAutomationProcessor extends WorkerHost {
  constructor(private readonly surveys: CsatSurveyService) {
    super();
  }

  async process(job: Job<CsatJobData>): Promise<CsatJobOutcome> {
    if (job.name === CSAT_JOB_NAME) {
      return this.surveys.sendSurvey(job.data);
    }
    throw new UnrecoverableError(`Unknown inbox automation job ${job.name}`);
  }
}
