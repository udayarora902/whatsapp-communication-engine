import { EVENTS } from '../../../common/events/event-names';
import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { DomainEventPublisher } from '../../../common/events/domain-event.publisher';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { InboundFlowReply } from '../../channels/providers/provider.interface';
import { ContactsService } from '../../contacts/contacts.service';
import { UpdateContactDto } from '../../contacts/dto/contacts.dto';
import { attributeMapping, flattenFlowResponse, FlowFieldValue } from './flow-definition';
import { flowRowIdFromToken } from './flow-token';

export const WHATSAPP_FLOW_COMPLETED = EVENTS.WHATSAPP_FLOW_COMPLETED;

export interface FlowReplyContext {
  organizationId: string;
  channelId: string;
  conversationId: string;
  contactId: string;
  messageId: string;
  contextProviderMessageId?: string;
  reply: InboundFlowReply;
}

// Stores completed flow responses from inbound nfm_reply messages, copies mapped answers into
// contact attributes and announces completion. Runs inside the inbound webhook processor.
@Injectable()
export class FlowResponseRecorder {
  private readonly logger = new Logger(FlowResponseRecorder.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly contacts: ContactsService,
    private readonly events: DomainEventPublisher,
  ) {}

  async record(ctx: FlowReplyContext): Promise<string | null> {
    const flow = await this.findFlow(ctx);
    const fields = flattenFlowResponse(ctx.reply.response);
    let responseId: string;
    try {
      const created = await this.prisma.flowResponse.create({
        data: {
          organizationId: ctx.organizationId,
          flowId: flow?.id ?? null,
          conversationId: ctx.conversationId,
          contactId: ctx.contactId,
          messageId: ctx.messageId,
          flowToken: ctx.reply.flowToken ?? null,
          response: ctx.reply.response as Prisma.InputJsonValue,
        },
        select: { id: true },
      });
      responseId = created.id;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return null;
      }
      throw error;
    }
    if (flow) {
      await this.applyAttributes(ctx, flow.definition, fields);
    }
    this.events.publish(WHATSAPP_FLOW_COMPLETED, ctx.organizationId, {
      flowId: flow?.id ?? null,
      responseId,
      contactId: ctx.contactId,
      conversationId: ctx.conversationId,
      fields,
    });
    return responseId;
  }

  // The token names the flow row. Tokens set by callers fall back to the flow message the customer
  // replied to, whose payload records the row id.
  private async findFlow(ctx: FlowReplyContext) {
    const select = { id: true, definition: true } as const;
    const fromToken = flowRowIdFromToken(ctx.reply.flowToken);
    if (fromToken) {
      const flow = await this.prisma.whatsAppFlow.findFirst({
        where: { id: fromToken, organizationId: ctx.organizationId },
        select,
      });
      if (flow) {
        return flow;
      }
    }
    if (!ctx.contextProviderMessageId) {
      return null;
    }
    const original = await this.prisma.message.findFirst({
      where: {
        organizationId: ctx.organizationId,
        channelId: ctx.channelId,
        providerMessageId: ctx.contextProviderMessageId,
      },
      select: { payload: true },
    });
    const rowId = (original?.payload as Record<string, unknown> | null)?.flowRowId;
    if (typeof rowId !== 'string') {
      return null;
    }
    return this.prisma.whatsAppFlow.findFirst({
      where: { id: rowId, organizationId: ctx.organizationId },
      select,
    });
  }

  private async applyAttributes(
    ctx: FlowReplyContext,
    definition: unknown,
    fields: Record<string, FlowFieldValue>,
  ): Promise<void> {
    const mapping = attributeMapping(definition);
    const attributes: Record<string, unknown> = {};
    for (const [field, attribute] of Object.entries(mapping)) {
      if (fields[field] !== undefined) {
        attributes[attribute] = fields[field];
      }
    }
    if (Object.keys(attributes).length === 0) {
      return;
    }
    try {
      await this.contacts.update(ctx.organizationId, ctx.contactId, {
        attributes,
      } as UpdateContactDto);
    } catch (error) {
      // A value that fails attribute validation must not lose the stored response.
      this.logger.warn(
        { flowResponse: ctx.messageId, err: (error as Error).message },
        'Flow attribute mapping was rejected',
      );
    }
  }
}
