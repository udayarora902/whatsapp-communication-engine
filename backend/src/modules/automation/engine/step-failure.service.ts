import { Injectable, Logger } from '@nestjs/common';
import { ExecutionStatus, StepStatus } from '@prisma/client';
import { UnrecoverableError } from 'bullmq';
import { ERROR_EDGE_LABEL, resolveNextNodeId } from './edge-resolver';
import { classifyError } from './error-classification';
import { StepFrame, StepOutcome } from './execution-engine.service';
import { ExecutionRepository } from './execution-repository';
import { StepQueueService } from './step-queue.service';

const DEFAULT_NODE_ATTEMPTS = 3;

// Decides what happens when a node handler throws: retry through BullMQ, follow the error edge,
// or fail the whole execution. Kept apart from the engine so each file stays readable.
@Injectable()
export class StepFailureService {
  private readonly logger = new Logger(StepFailureService.name);

  constructor(
    private readonly repo: ExecutionRepository,
    private readonly queue: StepQueueService,
  ) {}

  async handle(frame: StepFrame, error: unknown): Promise<StepOutcome> {
    const { execution, node, sequence, attempt } = frame;
    const classified = classifyError(error);
    const retry =
      (node.config.retry as { maxAttempts?: number } | undefined)?.maxAttempts ??
      DEFAULT_NODE_ATTEMPTS;
    const message = `${classified.code}: ${classified.message}`;
    if (classified.retryable && attempt < retry) {
      await this.repo.upsertStep({
        executionId: execution.id,
        nodeId: node.id,
        nodeType: node.type,
        sequence,
        status: StepStatus.RUNNING,
        error: message,
        attempt,
      });
      this.logger.warn(
        `Step ${sequence} of execution ${execution.id} failed (attempt ${attempt}), retrying: ${classified.code}`,
      );
      throw error instanceof Error ? error : new Error(message);
    }
    await this.repo.upsertStep({
      executionId: execution.id,
      nodeId: node.id,
      nodeType: node.type,
      sequence,
      status: StepStatus.FAILED,
      error: message,
      attempt,
      finished: true,
    });
    const errorEdgeTarget =
      node.config.onError === 'continue'
        ? resolveNextNodeId(frame.definition, node.id, ERROR_EDGE_LABEL)
        : undefined;
    if (errorEdgeTarget) {
      const context = {
        ...frame.context,
        lastError: { nodeId: node.id, code: classified.code, message: classified.message },
      };
      await this.repo.advance(execution.id, {
        stepCount: sequence,
        currentNodeId: errorEdgeTarget,
        context,
        status: ExecutionStatus.RUNNING,
        resumeAt: null,
      });
      await this.queue.enqueueStep({
        executionId: execution.id,
        nodeId: errorEdgeTarget,
        sequence: sequence + 1,
      });
      return 'continued';
    }
    await this.repo.finish(execution, ExecutionStatus.FAILED, {
      stepCount: execution.stepCount,
      context: frame.context,
      currentNodeId: node.id,
      error: message,
    });
    throw new UnrecoverableError(message);
  }
}
