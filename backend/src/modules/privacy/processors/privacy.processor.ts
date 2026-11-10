import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job, UnrecoverableError } from 'bullmq';
import { NotFoundDomainError } from '../../../common/errors/domain.errors';
import { QUEUES } from '../../../infra/queue/queue-names';
import { PrivacyJobRunner } from '../privacy-job.runner';
import { PRIVACY_JOB_ATTEMPTS, PrivacyJobData } from '../privacy.constants';

@Processor(QUEUES.PRIVACY, { concurrency: 2 })
export class PrivacyProcessor extends WorkerHost {
  constructor(private readonly runner: PrivacyJobRunner) {
    super();
  }

  async process(job: Job<PrivacyJobData>): Promise<{ status: string }> {
    const attempts = job.opts.attempts ?? PRIVACY_JOB_ATTEMPTS;
    try {
      const result = await this.runner.run(job.data.organizationId, job.data.requestId, {
        finalAttempt: job.attemptsMade + 1 >= attempts,
      });
      return { status: result.status };
    } catch (error) {
      if (error instanceof NotFoundDomainError) {
        throw new UnrecoverableError(error.message);
      }
      throw error;
    }
  }
}
