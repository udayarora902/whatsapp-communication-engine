import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { QUEUES } from '../../../infra/queue/queue-names';
import { ExecutionEngineService, StepOutcome } from '../engine/execution-engine.service';
import {
  STEP_JOB_NAME,
  StepJobKind,
  StepJobPayload,
  WAIT_TIMEOUT_JOB_NAME,
} from '../engine/step-job';

// One job per workflow step. All idempotency and retry decisions live in the engine; the
// processor only maps the job name onto the engine entry point.
@Processor(QUEUES.AUTOMATION, { concurrency: Number(process.env.WORKER_CONCURRENCY ?? 5) })
export class AutomationStepProcessor extends WorkerHost {
  private readonly logger = new Logger(AutomationStepProcessor.name);

  constructor(private readonly engine: ExecutionEngineService) {
    super();
  }

  async process(job: Job<StepJobPayload>): Promise<StepOutcome> {
    const kind: StepJobKind =
      job.name === WAIT_TIMEOUT_JOB_NAME ? WAIT_TIMEOUT_JOB_NAME : STEP_JOB_NAME;
    const outcome = await this.engine.runStep(job.data, kind);
    this.logger.debug(`execution ${job.data.executionId} step ${job.data.sequence}: ${outcome}`);
    return outcome;
  }
}
