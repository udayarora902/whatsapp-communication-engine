import { Injectable, Logger } from '@nestjs/common';
import { ExecutionStatus } from '@prisma/client';
import { DomainEvent } from '../../../common/events/event-names';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { SegmentsService } from '../../segments/segments.service';
import { ContextBuilder, buildEvaluationContext, ContactWithTags } from '../engine/context-builder';
import { ExecutionEngineService, PendingWait } from '../engine/execution-engine.service';
import { waitAcceptsEvent } from '../engine/wait-match';
import { ConditionGroup } from '../expressions/condition.types';
import { evaluateCondition } from '../expressions/condition-evaluator';
import { WorkflowCacheService } from '../workflow-cache.service';
import { computeDedupeKey } from './dedupe-key';
import { ExecutionStarterService } from './execution-starter.service';

@Injectable()
export class TriggerDispatchService {
  private readonly logger = new Logger(TriggerDispatchService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly workflows: WorkflowCacheService,
    private readonly starter: ExecutionStarterService,
    private readonly contextBuilder: ContextBuilder,
    private readonly segments: SegmentsService,
    private readonly engine: ExecutionEngineService,
  ) {}

  // Starts an execution for every active workflow of the event's trigger type whose filters match.
  async dispatch(event: DomainEvent): Promise<string[]> {
    const workflows = await this.workflows.getActive(event.organizationId, event.name);
    if (workflows.length === 0) {
      return [];
    }
    const payload = event.payload ?? {};
    const contactId = typeof payload.contactId === 'string' ? payload.contactId : null;
    const conversationId =
      typeof payload.conversationId === 'string' ? payload.conversationId : null;
    const contact = contactId
      ? await this.contextBuilder.loadContact(event.organizationId, contactId)
      : null;
    const occurredAt = new Date(event.occurredAt);
    const started: string[] = [];
    for (const workflow of workflows) {
      const filters = workflow.triggerConfig.filters as ConditionGroup | undefined;
      if (filters && !(await this.matches(filters, event, contact))) {
        continue;
      }
      const result = await this.starter.start({
        organizationId: event.organizationId,
        workflowId: workflow.id,
        versionId: workflow.versionId,
        entryNodeId: workflow.entryNodeId,
        contactId,
        conversationId,
        triggerEvent: { name: event.name, occurredAt: event.occurredAt, payload },
        dedupeKey: computeDedupeKey({
          workflowId: workflow.id,
          eventName: event.name,
          payload,
          occurredAt,
          windowMinutes: workflow.settings.dedupeWindowMinutes,
        }),
      });
      if (result) {
        started.push(result.id);
      }
    }
    return started;
  }

  // Resumes executions parked on an untilEvent wait for the same contact.
  async resumeWaiting(event: DomainEvent): Promise<number> {
    const contactId = event.payload?.contactId;
    if (typeof contactId !== 'string') {
      return 0;
    }
    const waiting = await this.prisma.workflowExecution.findMany({
      where: {
        organizationId: event.organizationId,
        contactId,
        status: ExecutionStatus.WAITING,
        context: { path: ['waitingFor', 'event'], equals: event.name },
      },
      select: { id: true, context: true, triggerEvent: true },
      take: 100,
    });
    let resumed = 0;
    for (const execution of waiting) {
      const pending = (execution.context as { waitingFor?: PendingWait }).waitingFor;
      const trigger = (execution.triggerEvent ?? {}) as { payload?: Record<string, unknown> };
      if (!pending || !waitAcceptsEvent(pending, trigger.payload ?? {}, event.payload ?? {})) {
        continue;
      }
      if (await this.engine.resumeFromEvent(execution.id, event.payload)) {
        resumed += 1;
      }
    }
    return resumed;
  }

  private async matches(
    filters: ConditionGroup,
    event: DomainEvent,
    contact: ContactWithTags | null,
  ): Promise<boolean> {
    const ctx = buildEvaluationContext(
      {
        id: 'pending',
        startedAt: new Date(event.occurredAt),
        context: {},
        triggerEvent: event as unknown as Record<string, unknown>,
      },
      contact,
    );
    try {
      return await evaluateCondition(filters, ctx, {
        isSegmentMember: (segmentId, id) =>
          this.segments.isMember(event.organizationId, segmentId, id),
      });
    } catch (error) {
      this.logger.warn(`Trigger filter evaluation failed: ${(error as Error).message}`);
      return false;
    }
  }
}
