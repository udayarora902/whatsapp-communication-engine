import { Injectable } from '@nestjs/common';
import {
  ExecutionStatus,
  Prisma,
  StepStatus,
  WorkflowExecution,
  WorkflowStatus,
} from '@prisma/client';
import { Paginated } from '../../common/dto/pagination.dto';
import { InvalidStateDomainError, NotFoundDomainError } from '../../common/errors/domain.errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { WorkflowDefinition } from './definition/workflow-definition.types';
import { ListExecutionsQueryDto } from './dto/execution.dto';
import { ManualTriggerDto } from './dto/trigger.dto';
import { StepQueueService } from './engine/step-queue.service';
import { ExecutionStarterService, StartedExecution } from './triggers/execution-starter.service';
import { WorkflowsService } from './workflows.service';

const ACTIVE: ExecutionStatus[] = [ExecutionStatus.RUNNING, ExecutionStatus.WAITING];

@Injectable()
export class ExecutionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: StepQueueService,
    private readonly starter: ExecutionStarterService,
    private readonly workflows: WorkflowsService,
  ) {}

  async list(
    organizationId: string,
    query: ListExecutionsQueryDto,
  ): Promise<Paginated<WorkflowExecution>> {
    const where: Prisma.WorkflowExecutionWhereInput = {
      organizationId,
      workflowId: query.workflowId,
      contactId: query.contactId,
      status: query.status as ExecutionStatus | undefined,
      startedAt: query.from || query.to ? { gte: query.from, lt: query.to } : undefined,
    };
    const [items, total] = await Promise.all([
      this.prisma.workflowExecution.findMany({
        where,
        orderBy: { startedAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.workflowExecution.count({ where }),
    ]);
    return {
      items,
      page: query.page,
      pageSize: query.pageSize,
      total,
      hasMore: query.page * query.pageSize < total,
    };
  }

  async get(organizationId: string, executionId: string) {
    const execution = await this.prisma.workflowExecution.findFirst({
      where: { id: executionId, organizationId },
      include: {
        steps: { orderBy: { sequence: 'asc' } },
        workflow: { select: { id: true, name: true, triggerType: true } },
        version: { select: { id: true, version: true } },
      },
    });
    if (!execution) {
      throw new NotFoundDomainError('Workflow execution', executionId);
    }
    return execution;
  }

  async cancel(organizationId: string, executionId: string): Promise<WorkflowExecution> {
    const execution = await this.get(organizationId, executionId);
    if (!ACTIVE.includes(execution.status)) {
      throw new InvalidStateDomainError(`Execution is already ${execution.status}`);
    }
    const updated = await this.prisma.workflowExecution.update({
      where: { id: execution.id },
      data: { status: ExecutionStatus.CANCELLED, finishedAt: new Date(), resumeAt: null },
    });
    // Best effort cleanup; any job that slips through exits on the status check in the engine.
    await this.queue.removePendingSteps(execution.id, execution.stepCount + 1);
    return updated;
  }

  // Re-runs a failed execution from the step that failed, keeping the earlier steps and context.
  async retry(organizationId: string, executionId: string): Promise<WorkflowExecution> {
    const execution = await this.get(organizationId, executionId);
    if (execution.status !== ExecutionStatus.FAILED) {
      throw new InvalidStateDomainError('Only failed executions can be retried');
    }
    const sequence = execution.stepCount + 1;
    const failedStep = execution.steps.find(
      (step) => step.sequence === sequence && step.status === StepStatus.FAILED,
    );
    const nodeId = failedStep?.nodeId ?? execution.currentNodeId;
    if (!nodeId) {
      throw new InvalidStateDomainError('Execution has no step to retry from');
    }
    const updated = await this.prisma.workflowExecution.update({
      where: { id: execution.id },
      data: {
        status: ExecutionStatus.RUNNING,
        error: null,
        finishedAt: null,
        resumeAt: null,
        currentNodeId: nodeId,
      },
    });
    await this.queue.enqueueStep(
      { executionId: execution.id, nodeId, sequence },
      { replace: true },
    );
    return updated;
  }

  async triggerManually(
    organizationId: string,
    workflowId: string,
    dto: ManualTriggerDto,
    actor: { userId?: string; apiKeyId?: string },
  ): Promise<StartedExecution> {
    const workflow = await this.workflows.get(organizationId, workflowId);
    if (workflow.status !== WorkflowStatus.ACTIVE || !workflow.activeVersion) {
      throw new InvalidStateDomainError('Only active workflows can be triggered');
    }
    const payload = dto.payload ?? {};
    this.starter.assertPayloadSize(payload);
    const contactId = await this.starter.resolveContactId(organizationId, dto);
    const definition = workflow.activeVersion.definition as unknown as WorkflowDefinition;
    const result = await this.starter.start({
      organizationId,
      workflowId: workflow.id,
      versionId: workflow.activeVersion.id,
      entryNodeId: definition.entryNodeId,
      contactId,
      triggerEvent: {
        name: 'api',
        occurredAt: new Date().toISOString(),
        payload: {
          ...payload,
          contactId: contactId ?? undefined,
          triggeredBy: actor.userId ?? actor.apiKeyId ?? null,
        },
      },
      dedupeKey: dto.dedupeKey ? `${workflow.id}:api:${dto.dedupeKey}` : null,
    });
    if (!result) {
      return { id: '', duplicate: true };
    }
    return result;
  }
}
