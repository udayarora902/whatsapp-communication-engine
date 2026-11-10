import { Injectable, Logger } from '@nestjs/common';
import { Contact } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { ConflictDomainError, NotFoundDomainError } from '../../common/errors/domain.errors';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { renderTemplate } from '../../common/utils/template-render';
import { AuditService } from '../audit/audit.service';
import { ContactsService } from '../contacts/contacts.service';
import { ConversationAccessService } from './conversation-access.service';
import { CreateSavedReplyDto, UpdateSavedReplyDto } from './dto/saved-replies.dto';

@Injectable()
export class SavedRepliesService {
  private readonly logger = new Logger(SavedRepliesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ConversationAccessService,
    private readonly contacts: ContactsService,
    private readonly audit: AuditService,
  ) {}

  list(organizationId: string) {
    return this.prisma.savedReply.findMany({
      where: { organizationId },
      orderBy: { shortcut: 'asc' },
    });
  }

  async get(organizationId: string, id: string) {
    const reply = await this.prisma.savedReply.findFirst({ where: { id, organizationId } });
    if (!reply) {
      throw new NotFoundDomainError('Saved reply', id);
    }
    return reply;
  }

  async create(organizationId: string, dto: CreateSavedReplyDto, principal: AuthPrincipal) {
    await this.assertShortcutFree(organizationId, dto.shortcut);
    const reply = await this.prisma.savedReply.create({
      data: { organizationId, ...dto, createdById: principal.userId },
    });
    await this.audit.recordFor(principal, {
      action: 'saved_reply.created',
      resourceType: 'saved_reply',
      resourceId: reply.id,
      metadata: { shortcut: reply.shortcut },
    });
    return reply;
  }

  async update(
    organizationId: string,
    id: string,
    dto: UpdateSavedReplyDto,
    principal: AuthPrincipal,
  ) {
    const reply = await this.get(organizationId, id);
    if (dto.shortcut && dto.shortcut !== reply.shortcut) {
      await this.assertShortcutFree(organizationId, dto.shortcut);
    }
    const updated = await this.prisma.savedReply.update({ where: { id: reply.id }, data: dto });
    await this.audit.recordFor(principal, {
      action: 'saved_reply.updated',
      resourceType: 'saved_reply',
      resourceId: reply.id,
      metadata: { fields: Object.keys(dto) },
    });
    return updated;
  }

  async remove(organizationId: string, id: string, principal: AuthPrincipal): Promise<void> {
    const reply = await this.get(organizationId, id);
    await this.prisma.savedReply.delete({ where: { id: reply.id } });
    await this.audit.recordFor(principal, {
      action: 'saved_reply.deleted',
      resourceType: 'saved_reply',
      resourceId: reply.id,
      metadata: { shortcut: reply.shortcut },
    });
  }

  async render(
    organizationId: string,
    id: string,
    conversationId: string,
    principal: AuthPrincipal,
  ): Promise<{ id: string; shortcut: string; body: string; rendered: string }> {
    const reply = await this.get(organizationId, id);
    const conversation = await this.access.requireVisible(
      organizationId,
      conversationId,
      principal,
    );
    const [contact, agent] = await Promise.all([
      this.prisma.contact.findFirstOrThrow({
        where: { id: conversation.contactId, organizationId },
      }),
      principal.userId
        ? this.prisma.user.findUnique({
            where: { id: principal.userId },
            select: { fullName: true, email: true },
          })
        : Promise.resolve(null),
    ]);
    const context = {
      ...this.contactContext(contact),
      agent: { name: agent?.fullName ?? '', email: agent?.email ?? '' },
      conversation: { id: conversation.id, subject: conversation.subject ?? '' },
    };
    return {
      id: reply.id,
      shortcut: reply.shortcut,
      body: reply.body,
      rendered: renderTemplate(reply.body, context),
    };
  }

  // The contacts domain owns the canonical template context. Until it ships, a minimal context
  // built from the contact row keeps saved replies usable.
  private contactContext(contact: Contact): Record<string, unknown> {
    try {
      return this.contacts.buildTemplateContext(contact);
    } catch (error) {
      this.logger.debug(`Falling back to local contact context: ${(error as Error).message}`);
      const firstName = contact.firstName ?? contact.fullName?.split(' ')[0] ?? '';
      return {
        contact: {
          id: contact.id,
          firstName,
          lastName: contact.lastName ?? '',
          fullName: contact.fullName ?? firstName,
          phone: contact.phoneE164,
          email: contact.email ?? '',
          city: contact.city ?? '',
          country: contact.country ?? '',
          attributes: contact.attributes ?? {},
        },
        firstName,
        name: contact.fullName ?? firstName,
      };
    }
  }

  private async assertShortcutFree(organizationId: string, shortcut: string): Promise<void> {
    const existing = await this.prisma.savedReply.findUnique({
      where: { organizationId_shortcut: { organizationId, shortcut } },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictDomainError('A saved reply with this shortcut already exists', {
        shortcut,
      });
    }
  }
}
