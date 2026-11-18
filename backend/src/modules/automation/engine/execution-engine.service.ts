import { Injectable } from '@nestjs/common';
import { ExecutionStatus, StepStatus } from '@prisma/client';
import { UnrecoverableError } from 'bullmq';
import {
  DEFAULT_MAX_STEPS,
  WorkflowDefinition,
  WorkflowNode,
  WorkflowSettings,
} from '../definition/workflow-definition.types';
import { ContextBuilder } from './context-builder';
import { resolveNextNodeId } from './edge-resolver';
import { ExecutionRepository, LoadedExecution, redactConfig } from './execution-repository';
import { HandlerRegistry } from './handlers/handler-registry';
import { ExecutionSnapshot, HandlerContext, HandlerResult } from './node-handler.interface';
import { STEP_JOB_NAME, StepJobKind, StepJobPayload } from './step-job';
import { StepFailureService } from './step-failure.service';
import { StepQueueService } from './step-queue.service';

export type StepOutcome = 'skipped' | 'advanced' | 'waiting' | 'completed' | 'failed' | 'continued';

export interface PendingWait {
  event: string;
  nodeId: string;
  sequence: number;
  timeoutAt: string;
  replyIds?: string[];
  contextMessageId?: string | null;
  timeoutNodeId?: string;
}

const ACTIVE_STATUSES: ExecutionStatus[] = [ExecutionStatus.RUNNING, ExecutionStatus.WAITING];

export interface StepFrame {
  execution: LoadedExecution;
  definition: WorkflowDefinition;
  node: WorkflowNode;
  sequence: number;
  attempt: number;
  context: Record<string, unknown>;
}

@Injectable()
export class ExecutionEngineService {
  constructor(
    private readonly repo: ExecutionRepository,
    private readonly contextBuilder: ContextBuilder,
    private readonly handlers: HandlerRegistry,
    private readonly queue: StepQueueService,
    private readonly failures: StepFailureService,
  ) {}

  // Runs exactly one node for an execution. Idempotent: a job whose sequence does not match the
  // persisted step count has already been processed (or superseded) and exits without effect.
  async runStep(payload: StepJobPayload, kind: StepJobKind = STEP_JOB_NAME): Promise<StepOutcome> {
    const execution = await this.repo.load(payload.executionId);
    if (!execution || !ACTIVE_STATUSES.includes(execution.status)) {
      return 'skipped';
    }
    if (payload.sequence !== execution.stepCount + 1) {
      return 'skipped';
    }
    const context = { ...(execution.context as Record<string, unknown>) };
    let nodeId = payload.nodeId;
    if (kind !== STEP_JOB_NAME) {
      const waiting = context.waitingFor as PendingWait | undefined;
      if (!waiting || waiting.sequence !== payload.sequence) {
        return 'skipped';
      }
      delete context.waitingFor;
      context.wait = { timedOut: true, event: null };
      // wait_for_reply routes a timeout through its own edge rather than the reply edge.
      nodeId = waiting.timeoutNodeId ?? payload.nodeId;
    }
    const definition = execution.version.definition as unknown as WorkflowDefinition;
    const node = definition.nodes.find((candidate) => candidate.id === nodeId);
    if (!node) {
      await this.repo.failOutright(execution, `NODE_NOT_FOUND: ${nodeId}`);
      throw new UnrecoverableError(`Node ${nodeId} not found in version ${execution.versionId}`);
    }
    const settings = (execution.workflow.settings ?? {}) as WorkflowSettings;
    const maxSteps = settings.maxSteps ?? DEFAULT_MAX_STEPS;
    if (payload.sequence > maxSteps) {
      await this.repo.failOutright(execution, 'STEP_LIMIT_EXCEEDED');
      throw new UnrecoverableError(`Execution ${execution.id} exceeded ${maxSteps} steps`);
    }
    const attempt = await this.repo.currentAttempt(execution.id, payload.sequence);
    const frame: StepFrame = {
      execution,
      definition,
      node,
      sequence: payload.sequence,
      attempt,
      context,
    };
    await this.repo.upsertStep({
      executionId: execution.id,
      nodeId: node.id,
      nodeType: node.type,
      sequence: payload.sequence,
      status: StepStatus.RUNNING,
      input: redactConfig(node.config),
      attempt,
    });
    let result: HandlerResult;
    try {
      const handlerContext = await this.buildHandlerContext(frame);
      result = await this.handlers.get(node.type).execute(handlerContext);
    } catch (error) {
      return this.failures.handle(frame, error);
    }
    return this.applyResult(frame, result);
  }

  // Called by the message.received listener when a waiting execution receives its event.
  async resumeFromEvent(
    executionId: string,
    eventPayload: Record<string, unknown>,
  ): Promise<boolean> {
    const execution = await this.repo.load(executionId);
    if (!execution || execution.status !== ExecutionStatus.WAITING) {
      return false;
    }
    const context = { ...(execution.context as Record<string, unknown>) };
    const waiting = context.waitingFor as PendingWait | undefined;
    if (!waiting || waiting.sequence !== execution.stepCount + 1) {
      return false;
    }
    delete context.waitingFor;
    context.wait = { timedOut: false, event: eventPayload };
    // Replies are exposed at context.reply so branch nodes can switch on context.reply.id.
    if (eventPayload.reply && typeof eventPayload.reply === 'object') {
      context.reply = eventPayload.reply;
    }
    await this.repo.advance(execution.id, {
      stepCount: execution.stepCount,
      currentNodeId: waiting.nodeId,
      context,
      status: ExecutionStatus.RUNNING,
      resumeAt: null,
    });
    await this.queue.enqueueStep({
      executionId: execution.id,
      nodeId: waiting.nodeId,
      sequence: waiting.sequence,
    });
    return true;
  }

  private async buildHandlerContext(frame: StepFrame): Promise<HandlerContext> {
    const { execution } = frame;
    const snapshot: ExecutionSnapshot = {
      id: execution.id,
      organizationId: execution.organizationId,
      workflowId: execution.workflowId,
      versionId: execution.versionId,
      contactId: execution.contactId,
      conversationId: execution.conversationId,
      stepCount: execution.stepCount,
      startedAt: execution.startedAt,
      context: frame.context,
      triggerEvent: execution.triggerEvent as Record<string, unknown>,
    };
    const { contact, evaluation } = await this.contextBuilder.build(snapshot);
    return {
      execution: snapshot,
      organization: execution.workflow.organization,
      node: frame.node,
      definition: frame.definition,
      sequence: frame.sequence,
      attempt: frame.attempt,
      contact,
      evaluation,
    };
  }

  private async applyResult(frame: StepFrame, result: HandlerResult): Promise<StepOutcome> {
    const { execution, node, sequence } = frame;
    const context = { ...frame.context, ...(result.contextPatch ?? {}) };
    await this.repo.upsertStep({
      executionId: execution.id,
      nodeId: node.id,
      nodeType: node.type,
      sequence,
      status: StepStatus.COMPLETED,
      output: result.output ?? {},
      attempt: frame.attempt,
      finished: true,
    });
    const conversationId =
      typeof result.contextPatch?.conversationId === 'string'
        ? result.contextPatch.conversationId
        : undefined;
    const nextNodeId = result.terminate
      ? undefined
      : resolveNextNodeId(frame.definition, node.id, result.nextEdgeLabel);
    if (!nextNodeId) {
      await this.repo.finish(execution, ExecutionStatus.COMPLETED, {
        stepCount: sequence,
        context,
        currentNodeId: node.id,
      });
      return 'completed';
    }
    const next: StepJobPayload = {
      executionId: execution.id,
      nodeId: nextNodeId,
      sequence: sequence + 1,
    };
    if (result.wait?.kind === 'until') {
      await this.repo.advance(execution.id, {
        stepCount: sequence,
        currentNodeId: nextNodeId,
        context,
        status: ExecutionStatus.WAITING,
        resumeAt: result.wait.resumeAt,
        conversationId,
      });
      await this.queue.enqueueStep(next, { delayMs: result.wait.resumeAt.getTime() - Date.now() });
      return 'waiting';
    }
    if (result.wait?.kind === 'event') {
      const { replyIds, contextMessageId, timeoutEdge } = result.wait;
      const pending: PendingWait = {
        event: result.wait.untilEvent,
        nodeId: nextNodeId,
        sequence: sequence + 1,
        timeoutAt: result.wait.timeoutAt.toISOString(),
        ...(replyIds ? { replyIds } : {}),
        ...(contextMessageId ? { contextMessageId } : {}),
        ...(timeoutEdge
          ? { timeoutNodeId: resolveNextNodeId(frame.definition, node.id, timeoutEdge) }
          : {}),
      };
      await this.repo.advance(execution.id, {
        stepCount: sequence,
        currentNodeId: nextNodeId,
        context: { ...context, waitingFor: pending },
        status: ExecutionStatus.WAITING,
        resumeAt: result.wait.timeoutAt,
        conversationId,
      });
      await this.queue.enqueueWaitTimeout(next, result.wait.timeoutAt.getTime() - Date.now());
      return 'waiting';
    }
    await this.repo.advance(execution.id, {
      stepCount: sequence,
      currentNodeId: nextNodeId,
      context,
      status: ExecutionStatus.RUNNING,
      resumeAt: null,
      conversationId,
    });
    await this.queue.enqueueStep(next);
    return 'advanced';
  }
}
