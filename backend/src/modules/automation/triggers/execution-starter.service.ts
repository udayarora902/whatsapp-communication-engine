import { Injectable, Logger } from '@nestjs/common';
import { ExecutionStatus, Prisma } from '@prisma/client';
import { DomainEventPublisher } from '../../../common/events/domain-event.publisher';
import { EVENTS } from '../../../common/events/event-names';
import { ValidationDomainError } from '../../../common/errors/domain.errors';
import { normalizePhone } from '../../../common/utils/phone';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { ContactsService } from '../../contacts/contacts.service';
import { StepQueueService } from '../engine/step-queue.service';

export interface TriggerEventRecord {
  name: string;
  occurredAt: string;
  payload: Record<string, unknown>;
}

export interface StartExecutionInput {
  organizationId: string;
  workflowId: string;
  versionId: string;
  entryNodeId: string;
  contactId?: string | null;
  conversationId?: string | null;
  triggerEvent: TriggerEventRecord;
  dedupeKey?: string | null;
}

export interface StartedExecution {
  id: string;
  duplicate: boolean;
}

@Injectable()
export class ExecutionStarterService {
  private readonly logger = new Logger(ExecutionStarterService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: StepQueueService,
    private readonly events: DomainEventPublisher,
    private readonly contacts: ContactsService,
  ) {}

  // Creates the execution row and enqueues the first step. A unique violation on the dedupe key
  // means the same event already started this workflow, which is reported instead of thrown.
  async start(input: StartExecutionInput): Promise<StartedExecution | null> {
    let executionId: string;
    try {
      const execution = await this.prisma.workflowExecution.create({
        data: {
          organizationId: input.organizationId,
          workflowId: input.workflowId,
          versionId: input.versionId,
          contactId: input.contactId ?? null,
          conversationId: input.conversationId ?? null,
          status: ExecutionStatus.RUNNING,
          triggerEvent: input.triggerEvent as unknown as Prisma.InputJsonValue,
          context: {},
          currentNodeId: input.entryNodeId,
          dedupeKey: input.dedupeKey ?? null,
        },
        select: { id: true },
      });
      executionId = execution.id;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        this.logger.debug(
          `Duplicate trigger for workflow ${input.workflowId} skipped (${input.dedupeKey})`,
        );
        return null;
      }
      throw error;
    }
    await this.queue.enqueueStep({ executionId, nodeId: input.entryNodeId, sequence: 1 });
    this.events.publish(EVENTS.WORKFLOW_EXECUTION_STARTED, input.organizationId, {
      executionId,
      workflowId: input.workflowId,
      contactId: input.contactId ?? null,
      trigger: input.triggerEvent.name,
    });
    return { id: executionId, duplicate: false };
  }

  // Manual and webhook triggers may name the contact by id or phone. Ids are verified against the
  // tenant; phones are normalized and created on demand through the contacts domain.
  async resolveContactId(
    organizationId: string,
    input: { contactId?: string; phoneE164?: string },
  ): Promise<string | null> {
    if (input.contactId) {
      const contact = await this.contacts.getById(organizationId, input.contactId);
      return contact.id;
    }
    if (input.phoneE164) {
      const phone = normalizePhone(input.phoneE164);
      const contact = await this.contacts.findOrCreateByPhone(organizationId, phone, {
        source: 'automation',
      });
      return contact.id;
    }
    return null;
  }

  assertPayloadSize(payload: Record<string, unknown>): void {
    if (Buffer.byteLength(JSON.stringify(payload), 'utf8') > 64 * 1024) {
      throw new ValidationDomainError('Trigger payload may not exceed 64 KB');
    }
  }
}
