import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { DomainEvent, EVENTS } from '../../../common/events/event-names';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { AiAgentRunnerService } from '../ai-agent-runner.service';

interface MessageReceivedPayload {
  messageId?: string;
  conversationId?: string;
}

@Injectable()
export class AiMessageListener {
  private readonly logger = new Logger(AiMessageListener.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly runner: AiAgentRunnerService,
  ) {}

  @OnEvent(EVENTS.MESSAGE_RECEIVED, { async: true, promisify: true })
  async onMessageReceived(event: DomainEvent<MessageReceivedPayload>): Promise<void> {
    const { messageId, conversationId } = event.payload ?? {};
    if (!messageId || !conversationId) {
      return;
    }
    try {
      const conversation = await this.prisma.conversation.findFirst({
        where: { id: conversationId, organizationId: event.organizationId },
        select: { aiHandling: true, aiAgentId: true },
      });
      if (!conversation?.aiHandling || !conversation.aiAgentId) {
        return;
      }
      await this.runner.enqueueInboundHandling({
        organizationId: event.organizationId,
        agentId: conversation.aiAgentId,
        conversationId,
        messageId,
      });
    } catch (error) {
      this.logger.warn({ conversationId, reason: String(error) }, 'Failed to enqueue AI handling');
    }
  }
}
