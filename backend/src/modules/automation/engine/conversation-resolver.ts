import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { HandlerContext, TerminalStepError } from './node-handler.interface';

// Several actions act on a conversation. The execution may already know it (message.received
// trigger), the payload may carry it, or we fall back to the contact's latest open conversation.
@Injectable()
export class ConversationResolver {
  constructor(private readonly prisma: PrismaService) {}

  async resolveConversationId(ctx: HandlerContext): Promise<string> {
    const organizationId = ctx.execution.organizationId;
    const payload =
      (ctx.execution.triggerEvent as { payload?: Record<string, unknown> }).payload ?? {};
    const fromContext = ctx.execution.context.conversationId;
    const candidate = ctx.execution.conversationId ?? payload.conversationId ?? fromContext;
    if (typeof candidate === 'string' && candidate.length > 0) {
      const found = await this.prisma.conversation.findFirst({
        where: { id: candidate, organizationId },
        select: { id: true },
      });
      if (found) {
        return found.id;
      }
    }
    if (!ctx.contact) {
      throw new TerminalStepError(
        'No conversation available for this execution',
        'CONVERSATION_REQUIRED',
      );
    }
    const latest = await this.prisma.conversation.findFirst({
      where: {
        organizationId,
        contactId: ctx.contact.id,
        status: { in: ['OPEN', 'PENDING', 'SNOOZED'] },
      },
      orderBy: { lastMessageAt: { sort: 'desc', nulls: 'last' } },
      select: { id: true },
    });
    if (!latest) {
      throw new TerminalStepError('The contact has no open conversation', 'CONVERSATION_REQUIRED');
    }
    return latest.id;
  }

  async resolveMessageId(ctx: HandlerContext, conversationId: string): Promise<string> {
    const payload =
      (ctx.execution.triggerEvent as { payload?: Record<string, unknown> }).payload ?? {};
    if (typeof payload.messageId === 'string' && payload.messageId.length > 0) {
      return payload.messageId;
    }
    const latest = await this.prisma.message.findFirst({
      where: { conversationId, organizationId: ctx.execution.organizationId, direction: 'INBOUND' },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    if (!latest) {
      throw new TerminalStepError(
        'The conversation has no inbound message to hand to the agent',
        'MESSAGE_REQUIRED',
      );
    }
    return latest.id;
  }
}
