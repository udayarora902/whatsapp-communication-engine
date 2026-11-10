import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { DomainEvent, EVENTS } from '../../../common/events/event-names';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { MessagingService } from '../../messaging/messaging.service';
import { AiAgentRunnerService } from '../ai-agent-runner.service';
import { normalizeAgentSettings } from '../ai-agents.types';

interface ConversationCreatedPayload {
  conversationId?: string;
  channelId?: string;
  contactId?: string;
}

@Injectable()
export class AiConversationListener {
  private readonly logger = new Logger(AiConversationListener.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly messaging: MessagingService,
    private readonly runner: AiAgentRunnerService,
  ) {}

  @OnEvent(EVENTS.CONVERSATION_CREATED, { async: true, promisify: true })
  async onConversationCreated(event: DomainEvent<ConversationCreatedPayload>): Promise<void> {
    const { conversationId, channelId, contactId } = event.payload ?? {};
    if (!conversationId || !channelId) {
      return;
    }
    const organizationId = event.organizationId;
    try {
      const agents = await this.prisma.aiAgent.findMany({
        where: { organizationId, status: 'ACTIVE', deletedAt: null },
        orderBy: { createdAt: 'asc' },
        select: { id: true, settings: true },
        take: 50,
      });
      const agent = agents.find((a) => {
        const settings = normalizeAgentSettings(a.settings);
        return (
          settings.autoHandleNewConversations &&
          (!settings.channelIds || settings.channelIds.includes(channelId))
        );
      });
      if (!agent) {
        return;
      }
      const updated = await this.prisma.conversation.updateMany({
        where: { id: conversationId, organizationId, aiAgentId: null },
        data: { aiHandling: true, aiAgentId: agent.id, version: { increment: 1 } },
      });
      if (updated.count === 0) {
        return;
      }
      const greeting = normalizeAgentSettings(agent.settings).greeting;
      if (greeting && contactId) {
        await this.messaging.enqueue({
          organizationId,
          channelId,
          contactId,
          conversationId,
          type: 'TEXT',
          text: greeting,
          senderType: 'AI_AGENT',
          idempotencyKey: `ai-greeting:${conversationId}`,
        });
      }
      // The inbound message that opened the conversation may have been published before this
      // listener flipped aiHandling, so it is enqueued here; the job id deduplicates.
      const inbound = await this.prisma.message.findFirst({
        where: { organizationId, conversationId, direction: 'INBOUND' },
        orderBy: { createdAt: 'desc' },
        select: { id: true },
      });
      if (inbound) {
        await this.runner.enqueueInboundHandling({
          organizationId,
          agentId: agent.id,
          conversationId,
          messageId: inbound.id,
        });
      }
    } catch (error) {
      this.logger.warn(
        { conversationId, reason: String(error) },
        'Failed to attach AI agent to conversation',
      );
    }
  }
}
