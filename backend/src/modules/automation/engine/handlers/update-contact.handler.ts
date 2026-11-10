import { Injectable } from '@nestjs/common';
import { OptInStatus, Prisma } from '@prisma/client';
import { EVENTS } from '../../../../common/events/event-names';
import { DomainEventPublisher } from '../../../../common/events/domain-event.publisher';
import { PrismaService } from '../../../../infra/prisma/prisma.service';
import { UpdateContactConfig } from '../../definition/workflow-definition.types';
import {
  HandlerContext,
  HandlerResult,
  NodeHandler,
  TerminalStepError,
} from '../node-handler.interface';
import { renderRecord } from '../render';

@Injectable()
export class UpdateContactHandler implements NodeHandler {
  readonly type = 'update_contact' as const;

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: DomainEventPublisher,
  ) {}

  async execute(ctx: HandlerContext): Promise<HandlerResult> {
    if (!ctx.contact) {
      throw new TerminalStepError(
        'update_contact requires an execution bound to a contact',
        'CONTACT_REQUIRED',
      );
    }
    const config = ctx.node.config as unknown as UpdateContactConfig;
    const organizationId = ctx.execution.organizationId;
    const rendered = renderRecord(
      config.attributes as Record<string, unknown> | undefined,
      ctx.evaluation,
    );
    const existing = (ctx.contact.attributes ?? {}) as Record<string, unknown>;
    const attributes = { ...existing, ...rendered };
    const data: Prisma.ContactUpdateManyMutationInput = {};
    if (config.attributes) {
      data.attributes = attributes as Prisma.InputJsonValue;
    }
    if (config.optInStatus) {
      data.optInStatus = config.optInStatus as OptInStatus;
      if (config.optInStatus === 'OPTED_IN') data.optedInAt = new Date();
      if (config.optInStatus === 'OPTED_OUT') data.optedOutAt = new Date();
    }
    // updateMany keeps the tenant filter in the query itself instead of trusting the contact id alone.
    const result = await this.prisma.contact.updateMany({
      where: { id: ctx.contact.id, organizationId, deletedAt: null },
      data,
    });
    if (result.count === 0) {
      throw new TerminalStepError('Contact no longer exists', 'CONTACT_NOT_FOUND');
    }
    const changes = {
      attributes: config.attributes ? Object.keys(rendered) : [],
      optInStatus: config.optInStatus ?? null,
    };
    this.events.publish(EVENTS.CONTACT_UPDATED, organizationId, {
      contactId: ctx.contact.id,
      changes,
      source: 'automation',
      executionId: ctx.execution.id,
    });
    return { output: changes };
  }
}
