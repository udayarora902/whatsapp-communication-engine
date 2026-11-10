import { Injectable } from '@nestjs/common';
import { ActorType, Conversation, Prisma } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { NotFoundDomainError } from '../../common/errors/domain.errors';
import { AuthPrincipal } from '../../common/types/auth-principal';
import {
  buildVisibilityScope,
  hasFullInboxVisibility,
  isConversationVisible,
} from './conversation-visibility';

// Shared tenant and visibility checks for every conversation centric service. A conversation an
// agent is not allowed to see is reported as missing rather than forbidden so ids do not leak.
@Injectable()
export class ConversationAccessService {
  constructor(private readonly prisma: PrismaService) {}

  async requireConversation(organizationId: string, conversationId: string): Promise<Conversation> {
    const conversation = await this.prisma.conversation.findFirst({
      where: { id: conversationId, organizationId },
    });
    if (!conversation) {
      throw new NotFoundDomainError('Conversation', conversationId);
    }
    return conversation;
  }

  async teamIdsFor(principal: AuthPrincipal, organizationId: string): Promise<string[]> {
    if (principal.actorType !== ActorType.USER || !principal.userId) {
      return [];
    }
    const memberships = await this.prisma.teamMember.findMany({
      where: { userId: principal.userId, team: { organizationId } },
      select: { teamId: true },
    });
    return memberships.map((m) => m.teamId);
  }

  async scopeFor(
    principal: AuthPrincipal,
    organizationId: string,
  ): Promise<Prisma.ConversationWhereInput | null> {
    if (hasFullInboxVisibility(principal)) {
      return null;
    }
    return buildVisibilityScope(principal, await this.teamIdsFor(principal, organizationId));
  }

  async requireVisible(
    organizationId: string,
    conversationId: string,
    principal: AuthPrincipal,
  ): Promise<Conversation> {
    const conversation = await this.requireConversation(organizationId, conversationId);
    if (hasFullInboxVisibility(principal)) {
      return conversation;
    }
    const teamIds = await this.teamIdsFor(principal, organizationId);
    if (!isConversationVisible(principal, teamIds, conversation)) {
      throw new NotFoundDomainError('Conversation', conversationId);
    }
    return conversation;
  }
}
