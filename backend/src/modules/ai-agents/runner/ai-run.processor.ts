import { Processor, WorkerHost } from '@nestjs/bullmq';
import { DelayedError, Job, UnrecoverableError } from 'bullmq';
import { QUEUES } from '../../../infra/queue/queue-names';
import { AiInboundHandlingInput } from '../ai-agents.contracts';
import {
  AiConversationRunService,
  ConversationRunOutcome,
  TerminalAiRunError,
} from './ai-conversation-run.service';

@Processor(QUEUES.AI)
export class AiRunProcessor extends WorkerHost {
  constructor(private readonly runner: AiConversationRunService) {
    super();
  }

  async process(job: Job<AiInboundHandlingInput>, token?: string): Promise<ConversationRunOutcome> {
    const attempts = job.opts.attempts ?? 1;
    const isFinalAttempt = job.attemptsMade + 1 >= attempts;
    let outcome: ConversationRunOutcome;
    try {
      outcome = await this.runner.handle(job.data, isFinalAttempt);
    } catch (error) {
      if (error instanceof TerminalAiRunError) {
        throw new UnrecoverableError(error.message);
      }
      throw error;
    }
    // A rate limited reply is postponed rather than dropped, and moving the job to the delayed
    // set does not consume a retry attempt. Without a lock token (direct calls in tests) the
    // outcome is simply returned.
    if (outcome.status === 'deferred' && token) {
      await job.moveToDelayed(Date.now() + outcome.retryAfterMs, token);
      throw new DelayedError();
    }
    return outcome;
  }
}
