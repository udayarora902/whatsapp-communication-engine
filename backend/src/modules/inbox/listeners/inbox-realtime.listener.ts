import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { DomainEvent, EVENTS } from '../../../common/events/event-names';
import { toCompactMessage } from '../conversation-presenters';
import { ConversationsQueryService } from '../conversations-query.service';
import { INBOX_SOCKET_EVENTS, InboxRealtimeService } from '../inbox-realtime.service';

type Payload = Record<string, unknown>;

function pickString(payload: Payload, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = payload[key];
    if (typeof value === 'string' && value.length > 0) {
      return value;
    }
  }
  const nested = payload.message ?? payload.conversation;
  return nested && typeof nested === 'object' ? pickString(nested as Payload, ...keys) : undefined;
}

// Translates domain events into compact socket payloads. Rows are reloaded by id so the
// payload shape never depends on what another domain happened to put in the event.
@Injectable()
export class InboxRealtimeListener {
  private readonly logger = new Logger(InboxRealtimeListener.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly queries: ConversationsQueryService,
    private readonly realtime: InboxRealtimeService,
  ) {}

  @OnEvent(EVENTS.MESSAGE_RECEIVED)
  @OnEvent(EVENTS.MESSAGE_SENT)
  async onMessageCreated(event: DomainEvent<Payload>): Promise<void> {
    await this.safely(async () => {
      const message = await this.loadMessage(event);
      if (!message) {
        return;
      }
      this.realtime.emitToOrganization(
        event.organizationId,
        INBOX_SOCKET_EVENTS.MESSAGE_CREATED,
        message,
      );
      this.realtime.emitToConversation(
        message.conversationId,
        INBOX_SOCKET_EVENTS.MESSAGE_CREATED,
        message,
      );
      await this.emitConversation(event.organizationId, message.conversationId);
    });
  }

  @OnEvent(EVENTS.MESSAGE_STATUS_UPDATED)
  @OnEvent(EVENTS.MESSAGE_FAILED)
  async onMessageStatus(event: DomainEvent<Payload>): Promise<void> {
    await this.safely(async () => {
      const message = await this.loadMessage(event);
      if (!message) {
        return;
      }
      const payload = {
        id: message.id,
        conversationId: message.conversationId,
        status: message.status,
        errorCode: message.errorCode,
        errorMessage: message.errorMessage,
        sentAt: message.sentAt,
        deliveredAt: message.deliveredAt,
        readAt: message.readAt,
        failedAt: message.failedAt,
      };
      this.realtime.emitToOrganization(
        event.organizationId,
        INBOX_SOCKET_EVENTS.MESSAGE_STATUS,
        payload,
      );
      this.realtime.emitToConversation(
        message.conversationId,
        INBOX_SOCKET_EVENTS.MESSAGE_STATUS,
        payload,
      );
    });
  }

  @OnEvent(EVENTS.CONVERSATION_CREATED)
  @OnEvent(EVENTS.CONVERSATION_ASSIGNED)
  @OnEvent(EVENTS.CONVERSATION_RESOLVED)
  @OnEvent(EVENTS.CONVERSATION_UPDATED)
  async onConversationChanged(event: DomainEvent<Payload>): Promise<void> {
    await this.safely(async () => {
      const conversationId = pickString(event.payload, 'conversationId', 'id');
      if (conversationId) {
        await this.emitConversation(event.organizationId, conversationId, event.name);
      }
    });
  }

  @OnEvent('notification.created')
  async onNotificationCreated(event: DomainEvent<Payload>): Promise<void> {
    await this.safely(async () => {
      const userId = pickString(event.payload, 'userId');
      if (userId) {
        this.realtime.emitToUser(userId, INBOX_SOCKET_EVENTS.NOTIFICATION_CREATED, event.payload);
      }
    });
  }

  private async emitConversation(
    organizationId: string,
    conversationId: string,
    reason?: string,
  ): Promise<void> {
    const summary = await this.queries.summary(organizationId, conversationId);
    if (!summary) {
      return;
    }
    const payload = { ...summary, reason: reason ?? null };
    this.realtime.emitToOrganization(
      organizationId,
      INBOX_SOCKET_EVENTS.CONVERSATION_UPDATED,
      payload,
    );
    this.realtime.emitToConversation(
      conversationId,
      INBOX_SOCKET_EVENTS.CONVERSATION_UPDATED,
      payload,
    );
    if (summary.assigneeId) {
      this.realtime.emitToUser(
        summary.assigneeId,
        INBOX_SOCKET_EVENTS.CONVERSATION_UPDATED,
        payload,
      );
    }
  }

  private async loadMessage(event: DomainEvent<Payload>) {
    const messageId = pickString(event.payload, 'messageId', 'id');
    if (!messageId) {
      return null;
    }
    const message = await this.prisma.message.findFirst({
      where: { id: messageId, organizationId: event.organizationId },
    });
    return message ? toCompactMessage(message) : null;
  }

  private async safely(fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
    } catch (error) {
      this.logger.error(`Realtime listener failed: ${(error as Error).message}`);
    }
  }
}
