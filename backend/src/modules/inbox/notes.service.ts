import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { ForbiddenDomainError, NotFoundDomainError } from '../../common/errors/domain.errors';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { PERMISSIONS } from '../rbac/permissions.catalog';
import { ConversationAccessService } from './conversation-access.service';
import { USER_SUMMARY_SELECT } from './conversation-presenters';

@Injectable()
export class NotesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ConversationAccessService,
  ) {}

  async list(organizationId: string, conversationId: string, principal: AuthPrincipal) {
    await this.access.requireVisible(organizationId, conversationId, principal);
    return this.prisma.conversationNote.findMany({
      where: { conversationId, conversation: { organizationId } },
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: { author: { select: USER_SUMMARY_SELECT } },
    });
  }

  async create(
    organizationId: string,
    conversationId: string,
    body: string,
    principal: AuthPrincipal,
  ) {
    await this.access.requireVisible(organizationId, conversationId, principal);
    if (!principal.userId) {
      throw new ForbiddenDomainError('Notes can only be written by users');
    }
    return this.prisma.conversationNote.create({
      data: { conversationId, authorId: principal.userId, body },
      include: { author: { select: USER_SUMMARY_SELECT } },
    });
  }

  async update(
    organizationId: string,
    conversationId: string,
    noteId: string,
    body: string,
    principal: AuthPrincipal,
  ) {
    const note = await this.requireEditable(organizationId, conversationId, noteId, principal);
    return this.prisma.conversationNote.update({
      where: { id: note.id },
      data: { body },
      include: { author: { select: USER_SUMMARY_SELECT } },
    });
  }

  async remove(
    organizationId: string,
    conversationId: string,
    noteId: string,
    principal: AuthPrincipal,
  ): Promise<void> {
    const note = await this.requireEditable(organizationId, conversationId, noteId, principal);
    await this.prisma.conversationNote.delete({ where: { id: note.id } });
  }

  // Authors edit their own notes. Inbox managers may clean up anyone's.
  private async requireEditable(
    organizationId: string,
    conversationId: string,
    noteId: string,
    principal: AuthPrincipal,
  ) {
    await this.access.requireVisible(organizationId, conversationId, principal);
    const note = await this.prisma.conversationNote.findFirst({
      where: { id: noteId, conversationId, conversation: { organizationId } },
    });
    if (!note) {
      throw new NotFoundDomainError('Note', noteId);
    }
    const isManager =
      principal.isPlatformAdmin || principal.permissions.includes(PERMISSIONS.INBOX_MANAGE);
    if (note.authorId !== principal.userId && !isManager) {
      throw new ForbiddenDomainError('Only the author can change this note');
    }
    return note;
  }
}
