import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../../infra/prisma/prisma.service';
import { NotificationsService } from '../../../notifications/notifications.service';
import {
  ToolExecutionContext,
  ToolExecutionError,
  ToolHandler,
  configString,
} from '../tool-handler.interface';

const DEFAULT_LABEL = 'ticket';

@Injectable()
export class CreateTicketHandler implements ToolHandler {
  readonly key = 'create_ticket' as const;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async execute(input: Record<string, unknown>, context: ToolExecutionContext): Promise<unknown> {
    if (!context.conversationId) {
      throw new ToolExecutionError('NO_CONVERSATION', 'This tool needs an active conversation');
    }
    const conversation = await this.prisma.conversation.findFirst({
      where: { id: context.conversationId, organizationId: context.organizationId },
      select: { id: true },
    });
    if (!conversation) {
      throw new ToolExecutionError('CONVERSATION_NOT_FOUND', 'Conversation was not found');
    }
    const labelName = configString(context.config, 'labelName') ?? DEFAULT_LABEL;
    const label = await this.prisma.conversationLabel.upsert({
      where: { organizationId_name: { organizationId: context.organizationId, name: labelName } },
      create: { organizationId: context.organizationId, name: labelName },
      update: {},
    });
    await this.prisma.conversationLabelAssignment.upsert({
      where: { conversationId_labelId: { conversationId: conversation.id, labelId: label.id } },
      create: { conversationId: conversation.id, labelId: label.id },
      update: {},
    });
    const recipients = await this.resolveRecipients(context);
    const subject = String(input.subject).slice(0, 200);
    const description = String(input.description).slice(0, 2000);
    const priority = typeof input.priority === 'string' ? input.priority : 'NORMAL';
    for (const userId of recipients) {
      await this.notifications.notify({
        organizationId: context.organizationId,
        userId,
        type: 'ai.ticket_created',
        title: `Ticket: ${subject}`,
        body: description,
        data: {
          conversationId: conversation.id,
          agentId: context.agentId,
          runId: context.runId,
          priority,
        },
      });
    }
    return { created: true, label: labelName, notifiedUsers: recipients.length, priority };
  }

  // Notify the configured user, otherwise the leads of the configured team. Membership is
  // checked against the organization so a stale id cannot notify an outsider.
  private async resolveRecipients(context: ToolExecutionContext): Promise<string[]> {
    const userId = configString(context.config, 'userId');
    if (userId) {
      const member = await this.prisma.organizationMember.findFirst({
        where: { organizationId: context.organizationId, userId },
        select: { userId: true },
      });
      return member ? [member.userId] : [];
    }
    const teamId = configString(context.config, 'teamId');
    if (teamId) {
      const leads = await this.prisma.teamMember.findMany({
        where: { teamId, isLead: true, team: { organizationId: context.organizationId } },
        select: { userId: true },
        take: 20,
      });
      return leads.map((l) => l.userId);
    }
    return [];
  }
}
