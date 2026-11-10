import { Injectable } from '@nestjs/common';
import { Conversation, ConversationStatus } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { NotFoundDomainError } from '../../common/errors/domain.errors';
import { DomainEventPublisher } from '../../common/events/domain-event.publisher';
import { EVENTS } from '../../common/events/event-names';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { AuditService } from '../audit/audit.service';
import { ConversationAccessService } from './conversation-access.service';
import { ConversationSlaService } from './conversation-sla.service';
import { AiHandlingDto, UpdateConversationDto } from './dto/conversations.dto';
import { ConversationChangedError, asRecord, toJson } from './inbox.types';

const REOPENED_FROM = new Set<ConversationStatus>([
  ConversationStatus.RESOLVED,
  ConversationStatus.CLOSED,
]);

// Status, priority, read state and AI handling changes. Assignment lives in ConversationsService.
@Injectable()
export class ConversationStatusService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ConversationAccessService,
    private readonly events: DomainEventPublisher,
    private readonly audit: AuditService,
    private readonly sla: ConversationSlaService,
  ) {}

  async update(
    organizationId: string,
    conversationId: string,
    dto: UpdateConversationDto,
    principal: AuthPrincipal,
  ): Promise<Conversation> {
    const conversation = await this.access.requireVisible(
      organizationId,
      conversationId,
      principal,
    );
    const metadata = { ...asRecord(conversation.metadata) };
    const data: Record<string, unknown> = {};
    if (dto.status) {
      data.status = dto.status;
      data.resolvedAt = dto.status === ConversationStatus.RESOLVED ? new Date() : null;
      data.snoozedUntil =
        dto.status === ConversationStatus.SNOOZED ? (dto.snoozedUntil ?? null) : null;
      // The column is the source of truth now; the legacy metadata key is dropped on any change.
      delete metadata.snoozedUntil;
      data.metadata = toJson(metadata);
      if (REOPENED_FROM.has(conversation.status) && !REOPENED_FROM.has(dto.status)) {
        data.resolutionDueAt = await this.sla.resolutionDueAt(organizationId);
        data.resolutionBreachedAt = null;
      }
    }
    if (dto.priority) {
      data.priority = dto.priority;
    }
    if (dto.subject !== undefined) {
      data.subject = dto.subject;
    }
    const result = await this.prisma.conversation.updateMany({
      where: {
        id: conversationId,
        organizationId,
        version: dto.expectedVersion ?? conversation.version,
      },
      data: { ...data, version: { increment: 1 } },
    });
    if (result.count === 0) {
      throw new ConversationChangedError(conversationId);
    }
    const updated = await this.access.requireConversation(organizationId, conversationId);
    if (dto.status === ConversationStatus.RESOLVED && conversation.status !== 'RESOLVED') {
      this.events.publish(EVENTS.CONVERSATION_RESOLVED, organizationId, {
        conversationId,
        resolvedById: principal.userId ?? null,
        resolvedAt: updated.resolvedAt?.toISOString() ?? null,
      });
    }
    this.events.publish(EVENTS.CONVERSATION_UPDATED, organizationId, {
      conversationId,
      changes: {
        status: dto.status,
        priority: dto.priority,
        subject: dto.subject,
        snoozedUntil: dto.status ? (updated.snoozedUntil?.toISOString() ?? null) : undefined,
      },
    });
    if (dto.status && dto.status !== conversation.status) {
      await this.audit.recordFor(principal, {
        action: 'conversation.status_changed',
        resourceType: 'conversation',
        resourceId: conversationId,
        metadata: { from: conversation.status, to: dto.status },
      });
    }
    return updated;
  }

  async markRead(
    organizationId: string,
    conversationId: string,
    principal: AuthPrincipal,
  ): Promise<Conversation> {
    await this.access.requireVisible(organizationId, conversationId, principal);
    await this.prisma.conversation.updateMany({
      where: { id: conversationId, organizationId },
      data: { unreadCount: 0 },
    });
    return this.access.requireConversation(organizationId, conversationId);
  }

  async setAiHandling(
    organizationId: string,
    conversationId: string,
    dto: AiHandlingDto,
    principal: AuthPrincipal,
  ): Promise<Conversation> {
    await this.access.requireVisible(organizationId, conversationId, principal);
    let aiAgentId: string | null = null;
    if (dto.enabled) {
      const agent = await this.prisma.aiAgent.findFirst({
        where: { id: dto.aiAgentId, organizationId, deletedAt: null },
        select: { id: true },
      });
      if (!agent) {
        throw new NotFoundDomainError('AI agent', dto.aiAgentId);
      }
      aiAgentId = agent.id;
    }
    await this.prisma.conversation.updateMany({
      where: { id: conversationId, organizationId },
      data: { aiHandling: dto.enabled, aiAgentId, version: { increment: 1 } },
    });
    this.events.publish(EVENTS.CONVERSATION_UPDATED, organizationId, {
      conversationId,
      changes: { aiHandling: dto.enabled, aiAgentId },
    });
    await this.audit.recordFor(principal, {
      action: dto.enabled ? 'conversation.ai_enabled' : 'conversation.ai_disabled',
      resourceType: 'conversation',
      resourceId: conversationId,
      metadata: { aiAgentId },
    });
    return this.access.requireConversation(organizationId, conversationId);
  }
}
