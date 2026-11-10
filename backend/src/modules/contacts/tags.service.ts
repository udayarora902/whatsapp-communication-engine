import { Injectable } from '@nestjs/common';
import { ContactTag, Prisma } from '@prisma/client';
import { DomainEventPublisher } from '../../common/events/domain-event.publisher';
import { EVENTS } from '../../common/events/event-names';
import { ConflictDomainError, NotFoundDomainError } from '../../common/errors/domain.errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { CreateTagDto, UpdateTagDto } from './dto/tags.dto';

@Injectable()
export class TagsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: DomainEventPublisher,
  ) {}

  list(organizationId: string) {
    return this.prisma.contactTag.findMany({
      where: { organizationId },
      orderBy: { name: 'asc' },
      take: 1000,
      include: { _count: { select: { assignments: true } } },
    });
  }

  async getById(organizationId: string, tagId: string): Promise<ContactTag> {
    const tag = await this.prisma.contactTag.findFirst({ where: { id: tagId, organizationId } });
    if (!tag) {
      throw new NotFoundDomainError('Tag', tagId);
    }
    return tag;
  }

  async create(organizationId: string, dto: CreateTagDto): Promise<ContactTag> {
    const name = dto.name.trim();
    const existing = await this.prisma.contactTag.findFirst({ where: { organizationId, name } });
    if (existing) {
      throw new ConflictDomainError(`Tag ${name} already exists`, { tagId: existing.id });
    }
    return this.prisma.contactTag.create({ data: { organizationId, name, color: dto.color } });
  }

  async update(organizationId: string, tagId: string, dto: UpdateTagDto): Promise<ContactTag> {
    const tag = await this.getById(organizationId, tagId);
    if (dto.name && dto.name.trim() !== tag.name) {
      const clash = await this.prisma.contactTag.findFirst({
        where: { organizationId, name: dto.name.trim(), NOT: { id: tag.id } },
      });
      if (clash) {
        throw new ConflictDomainError(`Tag ${dto.name} already exists`, { tagId: clash.id });
      }
    }
    return this.prisma.contactTag.update({
      where: { id: tag.id },
      data: { name: dto.name?.trim(), color: dto.color },
    });
  }

  async remove(organizationId: string, tagId: string): Promise<void> {
    const tag = await this.getById(organizationId, tagId);
    await this.prisma.contactTag.delete({ where: { id: tag.id } });
  }

  async ensureByNames(organizationId: string, names: string[]): Promise<ContactTag[]> {
    const unique = Array.from(new Set(names.map((n) => n.trim()).filter((n) => n.length > 0)));
    if (unique.length === 0) {
      return [];
    }
    await this.prisma.contactTag.createMany({
      data: unique.map((name) => ({ organizationId, name })),
      skipDuplicates: true,
    });
    return this.prisma.contactTag.findMany({ where: { organizationId, name: { in: unique } } });
  }

  async assign(
    organizationId: string,
    contactId: string,
    input: { tagIds?: string[]; tagNames?: string[] },
  ): Promise<ContactTag[]> {
    await this.requireContact(organizationId, contactId);
    const byId =
      input.tagIds && input.tagIds.length > 0
        ? await this.prisma.contactTag.findMany({
            where: { organizationId, id: { in: input.tagIds } },
          })
        : [];
    if (input.tagIds && byId.length !== new Set(input.tagIds).size) {
      throw new NotFoundDomainError('Tag');
    }
    const byName = await this.ensureByNames(organizationId, input.tagNames ?? []);
    const tags = dedupeTags([...byId, ...byName]);
    if (tags.length === 0) {
      return [];
    }
    const existing = await this.prisma.contactTagAssignment.findMany({
      where: { contactId, tagId: { in: tags.map((t) => t.id) } },
      select: { tagId: true },
    });
    const existingIds = new Set(existing.map((e) => e.tagId));
    const added = tags.filter((t) => !existingIds.has(t.id));
    if (added.length > 0) {
      await this.prisma.contactTagAssignment.createMany({
        data: added.map((t) => ({ contactId, tagId: t.id })),
        skipDuplicates: true,
      });
      for (const tag of added) {
        this.events.publish(EVENTS.CONTACT_TAG_ADDED, organizationId, {
          contactId,
          tagId: tag.id,
          tagName: tag.name,
        });
      }
    }
    return tags;
  }

  async unassign(organizationId: string, contactId: string, tagId: string): Promise<void> {
    await this.requireContact(organizationId, contactId);
    const tag = await this.getById(organizationId, tagId);
    const result = await this.prisma.contactTagAssignment.deleteMany({
      where: { contactId, tagId: tag.id },
    });
    if (result.count > 0) {
      this.events.publish(EVENTS.CONTACT_TAG_REMOVED, organizationId, {
        contactId,
        tagId: tag.id,
        tagName: tag.name,
      });
    }
  }

  async addTagByName(organizationId: string, contactId: string, tagName: string): Promise<void> {
    await this.assign(organizationId, contactId, { tagNames: [tagName] });
  }

  async removeTagByName(organizationId: string, contactId: string, tagName: string): Promise<void> {
    const tag = await this.prisma.contactTag.findFirst({
      where: { organizationId, name: tagName.trim() },
    });
    if (!tag) {
      return;
    }
    await this.unassign(organizationId, contactId, tag.id);
  }

  listForContact(organizationId: string, contactId: string): Promise<ContactTag[]> {
    return this.prisma.contactTag.findMany({
      where: { organizationId, assignments: { some: { contactId } } },
      orderBy: { name: 'asc' },
      take: 500,
    });
  }

  private async requireContact(organizationId: string, contactId: string): Promise<void> {
    const where: Prisma.ContactWhereInput = { id: contactId, organizationId, deletedAt: null };
    const contact = await this.prisma.contact.findFirst({ where, select: { id: true } });
    if (!contact) {
      throw new NotFoundDomainError('Contact', contactId);
    }
  }
}

function dedupeTags(tags: ContactTag[]): ContactTag[] {
  const seen = new Map<string, ContactTag>();
  for (const tag of tags) {
    seen.set(tag.id, tag);
  }
  return Array.from(seen.values());
}
