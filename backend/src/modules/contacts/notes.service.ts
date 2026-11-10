import { Injectable } from '@nestjs/common';
import { ContactNote } from '@prisma/client';
import { PaginationQueryDto, Paginated, paginate } from '../../common/dto/pagination.dto';
import { ForbiddenDomainError, NotFoundDomainError } from '../../common/errors/domain.errors';
import { AuthPrincipal } from '../../common/types/auth-principal';
import { PrismaService } from '../../infra/prisma/prisma.service';

@Injectable()
export class NotesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    organizationId: string,
    contactId: string,
    query: PaginationQueryDto,
  ): Promise<Paginated<ContactNote>> {
    await this.requireContact(organizationId, contactId);
    const where = { contactId };
    const [items, total] = await Promise.all([
      this.prisma.contactNote.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: query.skip,
        take: query.pageSize,
      }),
      this.prisma.contactNote.count({ where }),
    ]);
    return paginate(items, total, query);
  }

  async create(
    organizationId: string,
    contactId: string,
    authorId: string | undefined,
    body: string,
  ) {
    await this.requireContact(organizationId, contactId);
    return this.prisma.contactNote.create({
      data: { contactId, authorId: authorId ?? null, body },
    });
  }

  async update(
    organizationId: string,
    contactId: string,
    noteId: string,
    principal: AuthPrincipal,
    body: string,
  ) {
    const note = await this.requireNote(organizationId, contactId, noteId);
    this.assertAuthorOrManager(note, principal);
    return this.prisma.contactNote.update({ where: { id: note.id }, data: { body } });
  }

  async remove(
    organizationId: string,
    contactId: string,
    noteId: string,
    principal: AuthPrincipal,
  ): Promise<void> {
    const note = await this.requireNote(organizationId, contactId, noteId);
    this.assertAuthorOrManager(note, principal);
    await this.prisma.contactNote.delete({ where: { id: note.id } });
  }

  // Notes are personal annotations: only their author or someone with delete rights may change them.
  private assertAuthorOrManager(note: ContactNote, principal: AuthPrincipal): void {
    const isAuthor = note.authorId !== null && note.authorId === principal.userId;
    const canManage =
      principal.isPlatformAdmin || principal.permissions.includes('contacts:delete');
    if (!isAuthor && !canManage) {
      throw new ForbiddenDomainError('Only the author can change this note');
    }
  }

  private async requireNote(
    organizationId: string,
    contactId: string,
    noteId: string,
  ): Promise<ContactNote> {
    const note = await this.prisma.contactNote.findFirst({
      where: { id: noteId, contactId, contact: { organizationId } },
    });
    if (!note) {
      throw new NotFoundDomainError('Note', noteId);
    }
    return note;
  }

  private async requireContact(organizationId: string, contactId: string): Promise<void> {
    const contact = await this.prisma.contact.findFirst({
      where: { id: contactId, organizationId, deletedAt: null },
      select: { id: true },
    });
    if (!contact) {
      throw new NotFoundDomainError('Contact', contactId);
    }
  }
}
