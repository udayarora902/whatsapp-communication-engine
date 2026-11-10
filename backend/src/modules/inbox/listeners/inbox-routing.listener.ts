import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { DomainEvent, EVENTS } from '../../../common/events/event-names';
import { matchAssignmentRule } from '../assignment-rules';
import { ConversationSlaService } from '../conversation-sla.service';
import { ConversationRoutingService } from '../conversation-routing.service';
import { ConversationsService } from '../conversations.service';
import { InboxSettingsService } from '../inbox-settings.service';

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

// Applies assignment rules and the first response SLA when a conversation starts and when the
// first customer message lands. Later messages do not reroute an already owned conversation.
@Injectable()
export class InboxRoutingListener {
  private readonly logger = new Logger(InboxRoutingListener.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: InboxSettingsService,
    private readonly routing: ConversationRoutingService,
    private readonly conversations: ConversationsService,
    private readonly sla: ConversationSlaService,
  ) {}

  @OnEvent(EVENTS.CONVERSATION_CREATED)
  async onConversationCreated(event: DomainEvent<Payload>): Promise<void> {
    const conversationId = pickString(event.payload, 'conversationId', 'id');
    if (!conversationId) {
      return;
    }
    await this.safely(() => this.handle(event.organizationId, conversationId, null, true));
  }

  @OnEvent(EVENTS.MESSAGE_RECEIVED)
  async onMessageReceived(event: DomainEvent<Payload>): Promise<void> {
    const conversationId = pickString(event.payload, 'conversationId');
    if (!conversationId) {
      return;
    }
    const text = pickString(event.payload, 'body', 'text') ?? null;
    await this.safely(() => this.handle(event.organizationId, conversationId, text, false));
  }

  async handle(
    organizationId: string,
    conversationId: string,
    text: string | null,
    created: boolean,
  ): Promise<void> {
    const conversation = await this.prisma.conversation.findFirst({
      where: { id: conversationId, organizationId },
    });
    if (!conversation) {
      return;
    }
    await this.sla.ensureFirstResponseDue(organizationId, conversation);
    if (conversation.aiHandling || conversation.assigneeId || conversation.teamId) {
      return;
    }
    if (!created) {
      const inboundCount = await this.prisma.message.count({
        where: { organizationId, conversationId, direction: 'INBOUND' },
        take: 2,
      });
      if (inboundCount > 1) {
        return;
      }
    }
    const settings = await this.settings.get(organizationId);
    const rule = matchAssignmentRule(settings.assignmentRules, {
      channelId: conversation.channelId,
      text,
    });
    const teamId = rule?.teamId ?? settings.defaultTeamId;
    if (!teamId) {
      return;
    }
    const team = await this.prisma.team.findFirst({ where: { id: teamId, organizationId } });
    if (!team) {
      this.logger.warn(`Assignment rule points to missing team ${teamId}`);
      return;
    }
    const assigneeId = await this.routing.pickForTeam(organizationId, team, rule?.strategy);
    await this.conversations.assign(organizationId, conversationId, {
      assigneeId,
      teamId: team.id,
      reason: rule ? 'assignment_rule' : 'default_team',
    });
  }

  private async safely(fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
    } catch (error) {
      this.logger.error(`Routing listener failed: ${(error as Error).message}`);
    }
  }
}
