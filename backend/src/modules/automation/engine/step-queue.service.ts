import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { Job, Queue } from 'bullmq';
import { QUEUES } from '../../../infra/queue/queue-names';
import {
  STEP_JOB_NAME,
  StepJobPayload,
  WAIT_TIMEOUT_JOB_NAME,
  stepJobId,
  waitTimeoutJobId,
} from './step-job';

// Step jobs are retried by BullMQ for transient failures; the engine converts anything beyond the
// node's own retry budget into a terminal failure, so the queue level cap only guards runaways.
const STEP_JOB_ATTEMPTS = 10;

@Injectable()
export class StepQueueService {
  constructor(@InjectQueue(QUEUES.AUTOMATION) private readonly queue: Queue) {}

  async enqueueStep(
    payload: StepJobPayload,
    options: { delayMs?: number; replace?: boolean } = {},
  ): Promise<Job> {
    const jobId = stepJobId(payload.executionId, payload.sequence);
    if (options.replace) {
      await this.removeJob(jobId);
    }
    return this.queue.add(STEP_JOB_NAME, payload, {
      jobId,
      delay: options.delayMs && options.delayMs > 0 ? options.delayMs : undefined,
      attempts: STEP_JOB_ATTEMPTS,
      backoff: { type: 'exponential', delay: 2000 },
    });
  }

  async enqueueWaitTimeout(payload: StepJobPayload, delayMs: number): Promise<Job> {
    return this.queue.add(WAIT_TIMEOUT_JOB_NAME, payload, {
      jobId: waitTimeoutJobId(payload.executionId, payload.sequence),
      delay: Math.max(delayMs, 0),
      attempts: STEP_JOB_ATTEMPTS,
      backoff: { type: 'exponential', delay: 2000 },
    });
  }

  // Returns true when a job for the step is still queued, delayed or active.
  async isStepPending(executionId: string, sequence: number): Promise<boolean> {
    for (const jobId of [
      stepJobId(executionId, sequence),
      waitTimeoutJobId(executionId, sequence),
    ]) {
      const job = await this.queue.getJob(jobId);
      if (!job) {
        continue;
      }
      const state = await job.getState();
      if (
        state === 'waiting' ||
        state === 'delayed' ||
        state === 'active' ||
        state === 'prioritized'
      ) {
        return true;
      }
    }
    return false;
  }

  async removePendingSteps(executionId: string, sequence: number): Promise<void> {
    await this.removeJob(stepJobId(executionId, sequence));
    await this.removeJob(waitTimeoutJobId(executionId, sequence));
  }

  private async removeJob(jobId: string): Promise<void> {
    const job = await this.queue.getJob(jobId);
    if (!job) {
      return;
    }
    try {
      await job.remove();
    } catch {
      // An active job cannot be removed; the processor's sequence check makes it a no-op instead.
    }
  }
}
