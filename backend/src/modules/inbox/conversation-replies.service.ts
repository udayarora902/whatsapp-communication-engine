import { Injectable } from '@nestjs/common';
import { ActorType, Message } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { ValidationDomainError } from '../../common/errors/domain.errors';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { SendMessageInput, TemplateComponentInput } from '../messaging/messaging.contracts';
import { MessagingService } from '../messaging/messaging.service';
import { isWithinServiceWindow } from '../messaging/service-window';
import { ConversationAccessService } from './conversation-access.service';
import { ConversationsService } from './conversations.service';
import { ReplyDto } from './dto/reply.dto';
import { ServiceWindowClosedError } from './inbox.types';

const MEDIA_TYPES = new Set(['IMAGE', 'VIDEO', 'DOCUMENT', 'AUDIO']);

@Injectable()
export class ConversationRepliesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ConversationAccessService,
    private readonly conversations: ConversationsService,
    private readonly messaging: MessagingService,
  ) {}

  async reply(
    organizationId: string,
    conversationId: string,
    dto: ReplyDto,
    principal: AuthPrincipal,
  ): Promise<Message> {
    const conversation = await this.access.requireVisible(
      organizationId,
      conversationId,
      principal,
    );
    this.validateBody(dto);
    if (dto.type !== 'TEMPLATE' && !isWithinServiceWindow(conversation)) {
      throw new ServiceWindowClosedError(conversation.lastInboundAt);
    }
    const input: SendMessageInput = {
      organizationId,
      channelId: conversation.channelId,
      contactId: conversation.contactId,
      conversationId,
      type: dto.type,
      text: dto.text,
      template: dto.template
        ? {
            name: dto.template.name,
            language: dto.template.language,
            components: dto.template.components as TemplateComponentInput[] | undefined,
          }
        : undefined,
      media: dto.media,
      interactive: dto.interactive,
      idempotencyKey: dto.idempotencyKey,
      senderUserId: principal.userId,
      senderType: ActorType.USER,
    };
    const message = await this.messaging.enqueue(input);
    await this.prisma.conversation.updateMany({
      where: { id: conversationId, organizationId },
      data: {
        unreadCount: 0,
        ...(conversation.firstResponseAt ? {} : { firstResponseAt: new Date() }),
      },
    });
    // Replying to an unowned conversation claims it, which keeps follow ups with the same agent.
    if (!conversation.assigneeId && principal.userId) {
      await this.conversations.assign(organizationId, conversationId, {
        assigneeId: principal.userId,
        teamId: conversation.teamId,
        assignedById: principal.userId,
        reason: 'auto_assigned_on_reply',
        principal,
      });
    }
    return message;
  }

  private validateBody(dto: ReplyDto): void {
    if (dto.type === 'TEXT' && !dto.text?.trim()) {
      throw new ValidationDomainError('Text messages require a text body');
    }
    if (dto.type === 'TEMPLATE' && !dto.template) {
      throw new ValidationDomainError('Template messages require a template');
    }
    if (MEDIA_TYPES.has(dto.type) && !(dto.media?.storageKey || dto.media?.url)) {
      throw new ValidationDomainError('Media messages require media with a storageKey or url');
    }
    if (dto.type === 'INTERACTIVE' && !dto.interactive) {
      throw new ValidationDomainError('Interactive messages require an interactive payload');
    }
  }
}
