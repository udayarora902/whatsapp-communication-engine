import { Contact } from '@prisma/client';
import { EvaluationContext } from '../expressions/condition.types';
import {
  NodeType,
  WorkflowDefinition,
  WorkflowNode,
} from '../definition/workflow-definition.types';

export interface ExecutionSnapshot {
  id: string;
  organizationId: string;
  workflowId: string;
  versionId: string;
  contactId: string | null;
  conversationId: string | null;
  stepCount: number;
  startedAt: Date;
  context: Record<string, unknown>;
  triggerEvent: Record<string, unknown>;
}

export interface HandlerContext {
  execution: ExecutionSnapshot;
  organization: { id: string; timezone: string };
  node: WorkflowNode;
  definition: WorkflowDefinition;
  sequence: number;
  attempt: number;
  // Full contact row when the execution is bound to a contact, with tag names already attached.
  contact: (Contact & { tags: string[] }) | null;
  // Root object for conditions and Handlebars templates.
  evaluation: EvaluationContext;
}

export type WaitInstruction =
  { kind: 'until'; resumeAt: Date } | { kind: 'event'; untilEvent: string; timeoutAt: Date };

export interface HandlerResult {
  output?: unknown;
  // Edge label to follow. Undefined means the single unlabeled outgoing edge.
  nextEdgeLabel?: string;
  wait?: WaitInstruction;
  // Keys merged into execution.context before the next step runs.
  contextPatch?: Record<string, unknown>;
  // True ends the execution regardless of outgoing edges.
  terminate?: boolean;
}

export interface NodeHandler {
  readonly type: NodeType;
  execute(ctx: HandlerContext): Promise<HandlerResult>;
}

// Thrown by handlers for failures that retrying cannot fix (bad config, missing contact, 4xx).
export class TerminalStepError extends Error {
  constructor(
    message: string,
    readonly code = 'STEP_FAILED',
  ) {
    super(message);
    this.name = 'TerminalStepError';
  }
}

// Thrown by handlers for transient failures (network, 5xx, locks) that BullMQ should retry.
export class RetryableStepError extends Error {
  constructor(
    message: string,
    readonly code = 'STEP_RETRYABLE',
  ) {
    super(message);
    this.name = 'RetryableStepError';
  }
}
