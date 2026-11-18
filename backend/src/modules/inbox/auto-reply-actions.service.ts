import { Injectable, Logger } from '@nestjs/common';
import { ConversationStatus, Prisma } from '@prisma/client';
import { DomainEventPublisher } from '../../common/events/domain-event.publisher';
import { EVENTS } from '../../common/events/event-names';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { AutoReplyActions } from './auto-replies.service';
import { ConversationsService } from './conversations.service';
import { ConversationChangedError } from './inbox.types';

export const AUTO_REPLY_RESOLVE_SOURCE = 'auto_reply';

// Side effects a matched rule may apply. Each one is safe to repeat: tags are upserted, a team
// assignment that is already in place is skipped and resolving an already resolved conversation is
// a no-op.
@Injectable()
export class AutoReplyActionsService {
  private readonly logger = new Logger(AutoReplyActionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly conversations: ConversationsService,
    private readonly events: DomainEventPublisher,
  ) {}

  async apply(
    organizationId: string,
    conversationId: string,
    contactId: string,
    ruleId: string,
    actions: AutoReplyActions,
  ): Promise<void> {
    const steps: Array<[string, () => Promise<void>]> = [
      ['addTags', () => this.addTags(organizationId, contactId, actions.addTags ?? [])],
      ['assignTeam', () => this.assignTeam(organizationId, conversationId, actions.assignTeamId)],
      ['setPriority', () => this.setPriority(organizationId, conversationId, actions)],
      ['markResolved', () => this.resolve(organizationId, conversationId, actions, ruleId)],
    ];
    // One failing action must not stop the others.
    for (const [name, step] of steps) {
      try {
        await step();
      } catch (error) {
        this.logger.warn(`Auto reply ${ruleId} action ${name} failed: ${(error as Error).message}`);
      }
    }
  }

  private async addTags(organizationId: string, contactId: string, names: string[]): Promise<void> {
    for (const raw of new Set(names.map((n) => n.trim()).filter(Boolean))) {
      const tag = await this.prisma.contactTag.upsert({
        where: { organizationId_name: { organizationId, name: raw } },
        create: { organizationId, name: raw },
        update: {},
      });
      try {
        await this.prisma.contactTagAssignment.create({ data: { contactId, tagId: tag.id } });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          continue;
        }
        throw error;
      }
      this.events.publish(EVENTS.CONTACT_TAG_ADDED, organizationId, {
        contactId,
        tagId: tag.id,
        tagName: tag.name,
      });
    }
  }

  private async assignTeam(
    organizationId: string,
    conversationId: string,
    teamId: string | undefined,
  ): Promise<void> {
    if (!teamId) {
      return;
    }
    // The routing listener reacts to the same inbound message, so a version conflict is retried
    // once against the fresh row.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const conversation = await this.prisma.conversation.findFirst({
        where: { id: conversationId, organizationId },
        select: { teamId: true },
      });
      if (!conversation || conversation.teamId === teamId) {
        return;
      }
      try {
        await this.conversations.assignToTeam(organizationId, conversationId, teamId, {
          reason: 'auto_reply',
        });
        return;
      } catch (error) {
        if (!(error instanceof ConversationChangedError) || attempt === 1) {
          throw error;
        }
      }
    }
  }

  private async setPriority(
    organizationId: string,
    conversationId: string,
    actions: AutoReplyActions,
  ): Promise<void> {
    if (!actions.setPriority) {
      return;
    }
    const result = await this.prisma.conversation.updateMany({
      where: { id: conversationId, organizationId, priority: { not: actions.setPriority } },
      data: { priority: actions.setPriority, version: { increment: 1 } },
    });
    if (result.count > 0) {
      this.events.publish(EVENTS.CONVERSATION_UPDATED, organizationId, {
        conversationId,
        changes: { priority: actions.setPriority },
      });
    }
  }

  // Resolutions by a rule carry no resolver and a source, so CSAT surveys are not sent for them.
  private async resolve(
    organizationId: string,
    conversationId: string,
    actions: AutoReplyActions,
    ruleId: string,
  ): Promise<void> {
    if (!actions.markResolved) {
      return;
    }
    const resolvedAt = new Date();
    const result = await this.prisma.conversation.updateMany({
      where: {
        id: conversationId,
        organizationId,
        status: { notIn: [ConversationStatus.RESOLVED, ConversationStatus.CLOSED] },
      },
      data: {
        status: ConversationStatus.RESOLVED,
        resolvedAt,
        snoozedUntil: null,
        version: { increment: 1 },
      },
    });
    if (result.count === 0) {
      return;
    }
    this.events.publish(EVENTS.CONVERSATION_RESOLVED, organizationId, {
      conversationId,
      resolvedById: null,
      resolvedAt: resolvedAt.toISOString(),
      source: AUTO_REPLY_RESOLVE_SOURCE,
      ruleId,
    });
    this.events.publish(EVENTS.CONVERSATION_UPDATED, organizationId, {
      conversationId,
      changes: { status: ConversationStatus.RESOLVED },
    });
  }
}
