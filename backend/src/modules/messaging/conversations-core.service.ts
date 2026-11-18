import { Injectable } from '@nestjs/common';
import {
  ActorType,
  Conversation,
  ConversationStatus,
  MessageDirection,
  Prisma,
} from '@prisma/client';
import { DomainEventPublisher } from '../../common/events/domain-event.publisher';
import { EVENTS } from '../../common/events/event-names';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { DistributedLockService } from '../../infra/redis/distributed-lock.service';
import { readInboxSettings } from '../inbox/inbox-settings.util';
import { computeSlaDueAt } from '../inbox/sla';
import { ConversationCorrelationPort } from './messaging.contracts';

const ACTIVE_STATUSES: ConversationStatus[] = [
  ConversationStatus.OPEN,
  ConversationStatus.PENDING,
  ConversationStatus.SNOOZED,
];

export interface TouchMessage {
  id: string;
  direction: MessageDirection;
  createdAt: Date;
  senderType: ActorType;
  // Set for CSAT survey replies so a resolved conversation is not reopened by the answer.
  preserveStatus?: boolean;
}

export interface InboundResolveOptions {
  preserveStatus?: boolean;
}

// Owns conversation correlation and the counters every message flow updates. The inbox domain owns
// assignment and status transitions driven by agents.
@Injectable()
export class ConversationsCoreService implements ConversationCorrelationPort {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: DomainEventPublisher,
    private readonly locks: DistributedLockService,
  ) {}

  async findOrOpen(
    organizationId: string,
    channelId: string,
    contactId: string,
  ): Promise<Conversation> {
    const existing = await this.findActive(organizationId, channelId, contactId);
    if (existing) {
      return existing;
    }
    // Concurrent inbound and outbound flows for the same pair must not open two conversations.
    return this.locks.withLock(
      `conversation:${channelId}:${contactId}`,
      async () =>
        (await this.findActive(organizationId, channelId, contactId)) ??
        this.open(organizationId, channelId, contactId),
      { ttlMs: 10000, waitMs: 5000, retryMs: 50 },
    );
  }

  // Inbound traffic reopens a recently resolved conversation instead of starting a new thread, so
  // agents keep context. The organization setting reopenWindowHours bounds this; by default any
  // resolved or closed conversation is reopened.
  //
  // Reopen exemption contract (CSAT): when the inbound message is an interactive reply (button or
  // list) whose id starts with "csat:", the caller passes preserveStatus. The reply is attached to
  // the latest conversation of the pair whatever its status, the status is left unchanged and the
  // unread counter is not raised for a closed thread. Only when the pair has no conversation at all
  // is a new one opened. The inbox CSAT feature sends its survey options with ids like
  // "csat:{responseId}:{rating}" and reads the answer from MESSAGE_RECEIVED.reply.
  async resolveForInbound(
    organizationId: string,
    channelId: string,
    contactId: string,
    options: InboundResolveOptions = {},
  ): Promise<Conversation> {
    const active = await this.findActive(organizationId, channelId, contactId);
    if (active) {
      return active;
    }
    return this.locks.withLock(
      `conversation:${channelId}:${contactId}`,
      async () => {
        const again = await this.findActive(organizationId, channelId, contactId);
        if (again) {
          return again;
        }
        const last = await this.prisma.conversation.findFirst({
          where: {
            organizationId,
            channelId,
            contactId,
            status: { in: [ConversationStatus.RESOLVED, ConversationStatus.CLOSED] },
          },
          orderBy: { lastMessageAt: 'desc' },
        });
        if (last && options.preserveStatus) {
          return last;
        }
        if (last && (await this.withinReopenWindow(organizationId, last))) {
          return this.reopen(last);
        }
        return this.open(organizationId, channelId, contactId);
      },
      { ttlMs: 10000, waitMs: 5000, retryMs: 50 },
    );
  }

  async touchForMessage(
    conversationId: string,
    message: TouchMessage,
  ): Promise<Conversation | null> {
    const conversation = await this.prisma.conversation.findUnique({
      where: { id: conversationId },
    });
    if (!conversation) {
      return null;
    }
    const inbound = message.direction === MessageDirection.INBOUND;
    const humanOutbound = !inbound && message.senderType === ActorType.USER;
    const closed =
      conversation.status === ConversationStatus.RESOLVED ||
      conversation.status === ConversationStatus.CLOSED;
    const shouldReopen = inbound && closed && !message.preserveStatus;
    const data: Prisma.ConversationUpdateInput = {
      lastMessageAt: message.createdAt,
      version: { increment: 1 },
    };
    if (inbound) {
      data.lastInboundAt = message.createdAt;
      if (!(closed && message.preserveStatus)) {
        data.unreadCount = { increment: 1 };
      }
    } else {
      data.lastOutboundAt = message.createdAt;
      if (humanOutbound) {
        data.unreadCount = 0;
        if (!conversation.firstResponseAt) {
          data.firstResponseAt = message.createdAt;
        }
      }
    }
    if (shouldReopen) {
      data.status = ConversationStatus.OPEN;
      data.resolvedAt = null;
      data.resolutionDueAt = await this.resolutionDueAt(conversation.organizationId);
      data.resolutionBreachedAt = null;
    }
    const updated = await this.prisma.conversation.update({ where: { id: conversationId }, data });
    this.events.publish(EVENTS.CONVERSATION_UPDATED, updated.organizationId, {
      conversationId: updated.id,
      channelId: updated.channelId,
      contactId: updated.contactId,
      status: updated.status,
      unreadCount: updated.unreadCount,
      lastMessageAt: updated.lastMessageAt?.toISOString() ?? null,
      lastMessageId: message.id,
      direction: message.direction,
      reopened: shouldReopen,
    });
    return updated;
  }

  private findActive(
    organizationId: string,
    channelId: string,
    contactId: string,
  ): Promise<Conversation | null> {
    return this.prisma.conversation.findFirst({
      where: { organizationId, channelId, contactId, status: { in: ACTIVE_STATUSES } },
      orderBy: { lastMessageAt: { sort: 'desc', nulls: 'last' } },
    });
  }

  private async open(
    organizationId: string,
    channelId: string,
    contactId: string,
  ): Promise<Conversation> {
    const created = await this.prisma.conversation.create({
      data: {
        organizationId,
        channelId,
        contactId,
        status: ConversationStatus.OPEN,
        resolutionDueAt: await this.resolutionDueAt(organizationId),
      },
    });
    this.events.publish(EVENTS.CONVERSATION_CREATED, organizationId, {
      conversationId: created.id,
      channelId,
      contactId,
      status: created.status,
    });
    return created;
  }

  private async reopen(conversation: Conversation): Promise<Conversation> {
    const updated = await this.prisma.conversation.update({
      where: { id: conversation.id, version: conversation.version },
      data: {
        status: ConversationStatus.OPEN,
        resolvedAt: null,
        resolutionDueAt: await this.resolutionDueAt(conversation.organizationId),
        resolutionBreachedAt: null,
        version: { increment: 1 },
      },
    });
    this.events.publish(EVENTS.CONVERSATION_UPDATED, updated.organizationId, {
      conversationId: updated.id,
      channelId: updated.channelId,
      contactId: updated.contactId,
      status: updated.status,
      unreadCount: updated.unreadCount,
      lastMessageAt: updated.lastMessageAt?.toISOString() ?? null,
      reopened: true,
    });
    return updated;
  }

  // The resolution SLA clock restarts whenever a conversation is opened or reopened. Settings are
  // read here rather than in an inbox listener because inbound traffic runs in the worker, which
  // does not host the inbox module.
  private async resolutionDueAt(organizationId: string, from = new Date()): Promise<Date | null> {
    const organization = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { settings: true },
    });
    return computeSlaDueAt(from, readInboxSettings(organization?.settings).resolutionSlaMinutes);
  }

  private async withinReopenWindow(
    organizationId: string,
    conversation: Conversation,
  ): Promise<boolean> {
    const organization = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      select: { settings: true },
    });
    const settings = (organization?.settings ?? {}) as Record<string, unknown>;
    const hours = Number(settings.reopenWindowHours);
    if (!Number.isFinite(hours) || hours <= 0) {
      return true;
    }
    const reference =
      conversation.resolvedAt ?? conversation.lastMessageAt ?? conversation.updatedAt;
    return Date.now() - reference.getTime() < hours * 3600 * 1000;
  }
}
