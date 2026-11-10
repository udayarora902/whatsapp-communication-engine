import { Injectable, Logger } from '@nestjs/common';
import { ActorType, Conversation, ConversationStatus, Priority } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { NotFoundDomainError, ValidationDomainError } from '../../common/errors/domain.errors';
import { DomainEventPublisher } from '../../common/events/domain-event.publisher';
import { EVENTS } from '../../common/events/event-names';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ConversationAccessService } from './conversation-access.service';
import { ConversationRoutingService } from './conversation-routing.service';
import { InboxSettingsService } from './inbox-settings.service';
import { ConversationChangedError, PRIORITY_RANK, asRecord, toJson } from './inbox.types';

export interface AssignInput {
  assigneeId?: string | null;
  teamId?: string | null;
  assignedById?: string;
  reason?: string;
  expectedVersion?: number;
  principal?: AuthPrincipal;
}

@Injectable()
export class ConversationsService {
  private readonly logger = new Logger(ConversationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ConversationAccessService,
    private readonly routing: ConversationRoutingService,
    private readonly settings: InboxSettingsService,
    private readonly events: DomainEventPublisher,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
  ) {}

  async assign(
    organizationId: string,
    conversationId: string,
    input: AssignInput,
  ): Promise<Conversation> {
    const conversation = await this.access.requireConversation(organizationId, conversationId);
    const assigneeId = input.assigneeId ?? null;
    const teamId = input.teamId ?? null;
    await this.validateTarget(organizationId, assigneeId, teamId);
    const expectedVersion = input.expectedVersion ?? conversation.version;
    const now = new Date();
    const updated = await this.prisma.runInTransaction(async (tx) => {
      // The version guard makes two agents grabbing the same conversation a visible conflict
      // instead of a silent overwrite.
      const result = await tx.conversation.updateMany({
        where: { id: conversationId, organizationId, version: expectedVersion },
        data: { assigneeId, teamId, version: { increment: 1 } },
      });
      if (result.count === 0) {
        throw new ConversationChangedError(conversationId);
      }
      await tx.conversationAssignment.updateMany({
        where: { conversationId, unassignedAt: null },
        data: { unassignedAt: now },
      });
      if (assigneeId || teamId) {
        await tx.conversationAssignment.create({
          data: {
            conversationId,
            assigneeId,
            teamId,
            assignedById: input.assignedById ?? null,
            reason: input.reason ?? null,
            assignedAt: now,
          },
        });
      }
      return tx.conversation.findUniqueOrThrow({ where: { id: conversationId } });
    });
    this.events.publish(EVENTS.CONVERSATION_ASSIGNED, organizationId, {
      conversationId,
      assigneeId,
      teamId,
      previousAssigneeId: conversation.assigneeId,
      previousTeamId: conversation.teamId,
      assignedById: input.assignedById ?? null,
      reason: input.reason ?? null,
    });
    if (assigneeId && assigneeId !== input.assignedById) {
      await this.notifications.notify({
        organizationId,
        userId: assigneeId,
        type: 'conversation.assigned',
        title: 'A conversation was assigned to you',
        data: { conversationId, assignedById: input.assignedById ?? null },
      });
    }
    await this.recordAudit(organizationId, input.principal, input.assignedById, {
      action: 'conversation.assigned',
      resourceId: conversationId,
      metadata: { assigneeId, teamId, reason: input.reason ?? null },
    });
    return updated;
  }

  // Assigning to a team lets the team strategy pick the agent. MANUAL teams keep it unassigned.
  async assignToTeam(
    organizationId: string,
    conversationId: string,
    teamId: string,
    input: Omit<AssignInput, 'assigneeId' | 'teamId'>,
  ): Promise<Conversation> {
    const team = await this.prisma.team.findFirst({ where: { id: teamId, organizationId } });
    if (!team) {
      throw new NotFoundDomainError('Team', teamId);
    }
    const assigneeId = await this.routing.pickForTeam(organizationId, team);
    return this.assign(organizationId, conversationId, { ...input, assigneeId, teamId });
  }

  async requestHumanHandover(
    organizationId: string,
    conversationId: string,
    reason: string,
  ): Promise<Conversation> {
    const conversation = await this.access.requireConversation(organizationId, conversationId);
    const priority =
      PRIORITY_RANK[conversation.priority] < PRIORITY_RANK.HIGH
        ? Priority.HIGH
        : conversation.priority;
    const metadata = {
      ...asRecord(conversation.metadata),
      handoverReason: reason,
      handoverRequestedAt: new Date().toISOString(),
    };
    const result = await this.prisma.conversation.updateMany({
      where: { id: conversationId, organizationId, version: conversation.version },
      data: {
        aiHandling: false,
        aiAgentId: null,
        status: ConversationStatus.OPEN,
        resolvedAt: null,
        priority,
        metadata: toJson(metadata),
        version: { increment: 1 },
      },
    });
    if (result.count === 0) {
      throw new ConversationChangedError(conversationId);
    }
    const settings = await this.settings.get(organizationId);
    let teamId: string | null = null;
    let assigneeId: string | null = null;
    if (settings.defaultTeamId) {
      const team = await this.prisma.team.findFirst({
        where: { id: settings.defaultTeamId, organizationId },
      });
      if (team) {
        teamId = team.id;
        assigneeId = await this.routing.pickForTeam(organizationId, team);
      }
    }
    if (!teamId) {
      assigneeId = await this.routing.pickLeastBusyInOrganization(organizationId);
    }
    let updated: Conversation;
    if (assigneeId || teamId) {
      updated = await this.assign(organizationId, conversationId, {
        assigneeId,
        teamId,
        reason: `handover: ${reason}`,
      });
    } else {
      this.logger.warn(`No agent available for handover of conversation ${conversationId}`);
      updated = await this.access.requireConversation(organizationId, conversationId);
    }
    this.events.publish(EVENTS.CONVERSATION_UPDATED, organizationId, {
      conversationId,
      changes: { aiHandling: false, status: 'OPEN', priority, handoverReason: reason },
    });
    await this.recordAudit(organizationId, undefined, undefined, {
      action: 'conversation.handover_requested',
      resourceId: conversationId,
      metadata: { reason, assigneeId, teamId },
    });
    return updated;
  }

  private async validateTarget(
    organizationId: string,
    assigneeId: string | null,
    teamId: string | null,
  ): Promise<void> {
    if (assigneeId) {
      const member = await this.prisma.organizationMember.findFirst({
        where: { organizationId, userId: assigneeId, status: 'ACTIVE' },
        select: { id: true },
      });
      if (!member) {
        throw new ValidationDomainError('Assignee is not an active member of this organization', {
          assigneeId,
        });
      }
    }
    if (teamId) {
      const team = await this.prisma.team.findFirst({
        where: { id: teamId, organizationId },
        select: { id: true },
      });
      if (!team) {
        throw new NotFoundDomainError('Team', teamId);
      }
      if (assigneeId) {
        const membership = await this.prisma.teamMember.findUnique({
          where: { teamId_userId: { teamId, userId: assigneeId } },
        });
        if (!membership) {
          throw new ValidationDomainError('Assignee does not belong to the team', {
            assigneeId,
            teamId,
          });
        }
      }
    }
  }

  private recordAudit(
    organizationId: string,
    principal: AuthPrincipal | undefined,
    actorUserId: string | undefined,
    entry: { action: string; resourceId: string; metadata: Record<string, unknown> },
  ): Promise<void> {
    if (principal) {
      return this.audit.recordFor(principal, { ...entry, resourceType: 'conversation' });
    }
    return this.audit.record({
      ...entry,
      organizationId,
      resourceType: 'conversation',
      actorUserId: actorUserId ?? null,
      actorType: actorUserId ? ActorType.USER : ActorType.SYSTEM,
    });
  }
}
