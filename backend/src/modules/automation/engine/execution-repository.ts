import { Injectable } from '@nestjs/common';
import { ExecutionStatus, Prisma, StepStatus, UsageMeter } from '@prisma/client';
import { DomainEventPublisher } from '../../../common/events/domain-event.publisher';
import { EVENTS } from '../../../common/events/event-names';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { UsageService } from '../../billing/usage.service';

const SENSITIVE_CONFIG_KEYS = /^(headers|secret|token|authorization|password)$/i;

export type LoadedExecution = Prisma.WorkflowExecutionGetPayload<{
  include: {
    version: { select: { id: true; definition: true } };
    workflow: {
      select: {
        id: true;
        settings: true;
        status: true;
        organization: { select: { id: true; timezone: true } };
      };
    };
  };
}>;

export interface StepRecord {
  executionId: string;
  nodeId: string;
  nodeType: string;
  sequence: number;
  status: StepStatus;
  input?: unknown;
  output?: unknown;
  error?: string | null;
  attempt: number;
  finished?: boolean;
}

// Node config is stored as the step input for debugging, with header and secret values masked.
export function redactConfig(config: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(config)) {
    out[key] = SENSITIVE_CONFIG_KEYS.test(key) ? '[redacted]' : value;
  }
  return out;
}

function toJson(value: unknown): Prisma.InputJsonValue | typeof Prisma.JsonNull {
  if (value === undefined || value === null) {
    return Prisma.JsonNull;
  }
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

@Injectable()
export class ExecutionRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: DomainEventPublisher,
    private readonly usage: UsageService,
  ) {}

  load(executionId: string): Promise<LoadedExecution | null> {
    return this.prisma.workflowExecution.findUnique({
      where: { id: executionId },
      include: {
        version: { select: { id: true, definition: true } },
        workflow: {
          select: {
            id: true,
            settings: true,
            status: true,
            organization: { select: { id: true, timezone: true } },
          },
        },
      },
    });
  }

  async currentAttempt(executionId: string, sequence: number): Promise<number> {
    const existing = await this.prisma.workflowExecutionStep.findUnique({
      where: { executionId_sequence: { executionId, sequence } },
      select: { attempt: true, status: true },
    });
    if (!existing) {
      return 1;
    }
    return existing.status === StepStatus.RUNNING ? existing.attempt : existing.attempt + 1;
  }

  async upsertStep(record: StepRecord): Promise<void> {
    const data = {
      nodeId: record.nodeId,
      nodeType: record.nodeType,
      status: record.status,
      input: record.input === undefined ? undefined : toJson(record.input),
      output: record.output === undefined ? undefined : toJson(record.output),
      error: record.error ?? null,
      attempt: record.attempt,
      finishedAt: record.finished ? new Date() : null,
    };
    await this.prisma.workflowExecutionStep.upsert({
      where: {
        executionId_sequence: { executionId: record.executionId, sequence: record.sequence },
      },
      create: { executionId: record.executionId, sequence: record.sequence, ...data },
      update: data,
    });
  }

  async advance(
    executionId: string,
    input: {
      stepCount: number;
      currentNodeId: string | null;
      context: Record<string, unknown>;
      status: ExecutionStatus;
      resumeAt?: Date | null;
      conversationId?: string | null;
    },
  ): Promise<void> {
    await this.prisma.workflowExecution.update({
      where: { id: executionId },
      data: {
        stepCount: input.stepCount,
        currentNodeId: input.currentNodeId,
        context: toJson(input.context),
        status: input.status,
        resumeAt: input.resumeAt ?? null,
        conversationId: input.conversationId === undefined ? undefined : input.conversationId,
      },
    });
  }

  async finish(
    execution: LoadedExecution,
    status: Extract<ExecutionStatus, 'COMPLETED' | 'FAILED'>,
    input: {
      stepCount: number;
      context: Record<string, unknown>;
      currentNodeId: string | null;
      error?: string;
    },
  ): Promise<void> {
    await this.prisma.workflowExecution.update({
      where: { id: execution.id },
      data: {
        status,
        stepCount: input.stepCount,
        context: toJson(input.context),
        currentNodeId: input.currentNodeId,
        error: input.error ?? null,
        resumeAt: null,
        finishedAt: new Date(),
      },
    });
    this.events.publish(EVENTS.WORKFLOW_EXECUTION_FINISHED, execution.organizationId, {
      executionId: execution.id,
      workflowId: execution.workflowId,
      contactId: execution.contactId,
      status,
      error: input.error ?? null,
    });
    await this.usage.record({
      organizationId: execution.organizationId,
      meter: UsageMeter.WORKFLOW_EXECUTIONS,
      quantity: 1,
      referenceType: 'workflow_execution',
      referenceId: execution.id,
      idempotencyKey: `execution:${execution.id}`,
      metadata: { workflowId: execution.workflowId, status },
    });
  }

  // Marks an execution as failed without touching steps, used for engine level problems such as
  // a missing node or a definition that can no longer be loaded.
  async failOutright(execution: LoadedExecution, error: string): Promise<void> {
    await this.finish(execution, ExecutionStatus.FAILED, {
      stepCount: execution.stepCount,
      context: execution.context as Record<string, unknown>,
      currentNodeId: execution.currentNodeId,
      error,
    });
  }

  async touch(executionId: string): Promise<void> {
    // The updatedAt column doubles as the stall detector heartbeat for long running executions.
    await this.prisma.workflowExecution.update({
      where: { id: executionId },
      data: { updatedAt: new Date() },
    });
  }
}
