import { Injectable } from '@nestjs/common';
import { ChannelType, OptInStatus, Prisma } from '@prisma/client';
import { DomainEventPublisher } from '../../common/events/domain-event.publisher';
import { EVENTS } from '../../common/events/event-names';
import { NotFoundDomainError } from '../../common/errors/domain.errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { ContactAttributesService } from './contact-attributes.service';
import { BulkDeleteContactsDto, BulkUpdateContactsDto } from './dto/contacts.dto';

export interface BulkUpdateResult {
  matched: number;
  tagsAdded: number;
  tagsRemoved: number;
  attributesUpdated: number;
  optInUpdated: number;
}

@Injectable()
export class ContactBulkService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly attributes: ContactAttributesService,
    private readonly events: DomainEventPublisher,
  ) {}

  // One statement, scoped to the organization. Ids that are unknown, in another organization,
  // already deleted or erased are skipped, so a retry after a dropped connection is safe.
  async bulkDelete(
    organizationId: string,
    dto: BulkDeleteContactsDto,
  ): Promise<{ requested: number; deleted: number }> {
    const ids = [...new Set(dto.ids)];
    const result = await this.prisma.contact.updateMany({
      where: { organizationId, id: { in: ids }, deletedAt: null, erasedAt: null },
      data: { deletedAt: new Date() },
    });
    return { requested: ids.length, deleted: result.count };
  }

  async bulkUpdate(organizationId: string, dto: BulkUpdateContactsDto): Promise<BulkUpdateResult> {
    const contacts = await this.prisma.contact.findMany({
      where: { organizationId, id: { in: dto.ids }, deletedAt: null },
      select: { id: true, phoneE164: true },
    });
    const ids = contacts.map((c) => c.id);
    const result: BulkUpdateResult = {
      matched: ids.length,
      tagsAdded: 0,
      tagsRemoved: 0,
      attributesUpdated: 0,
      optInUpdated: 0,
    };
    if (ids.length === 0) {
      return result;
    }
    const attributes = dto.setAttributes
      ? await this.attributes.validateAttributes(organizationId, dto.setAttributes)
      : undefined;
    const tags = await this.resolveTags(organizationId, [
      ...(dto.addTagIds ?? []),
      ...(dto.removeTagIds ?? []),
    ]);

    await this.prisma.runInTransaction(
      async (tx) => {
        if (dto.addTagIds && dto.addTagIds.length > 0) {
          const created = await tx.contactTagAssignment.createMany({
            data: ids.flatMap((contactId) => dto.addTagIds!.map((tagId) => ({ contactId, tagId }))),
            skipDuplicates: true,
          });
          result.tagsAdded = created.count;
        }
        if (dto.removeTagIds && dto.removeTagIds.length > 0) {
          const removed = await tx.contactTagAssignment.deleteMany({
            where: { contactId: { in: ids }, tagId: { in: dto.removeTagIds } },
          });
          result.tagsRemoved = removed.count;
        }
        if (attributes && Object.keys(attributes).length > 0) {
          // Prisma cannot merge JSON in updateMany, so the jsonb concatenation runs as parameterized SQL.
          result.attributesUpdated = await tx.$executeRaw`
          UPDATE "contacts" SET "attributes" = "attributes" || ${JSON.stringify(attributes)}::jsonb, "updatedAt" = NOW()
          WHERE "organizationId" = ${organizationId}::uuid AND "id" IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})`;
        }
        if (dto.optInStatus) {
          result.optInUpdated = await this.applyOptIn(
            tx,
            organizationId,
            contacts,
            dto.optInStatus,
          );
        }
      },
      { timeout: 60000 },
    );

    const changedFields = [
      ...(dto.setAttributes ? ['attributes'] : []),
      ...(dto.optInStatus ? ['optInStatus'] : []),
    ];
    for (const contactId of ids) {
      if (changedFields.length > 0) {
        this.events.publish(EVENTS.CONTACT_UPDATED, organizationId, { contactId, changedFields });
      }
      for (const tagId of dto.addTagIds ?? []) {
        this.events.publish(EVENTS.CONTACT_TAG_ADDED, organizationId, {
          contactId,
          tagId,
          tagName: tags.get(tagId),
        });
      }
      for (const tagId of dto.removeTagIds ?? []) {
        this.events.publish(EVENTS.CONTACT_TAG_REMOVED, organizationId, {
          contactId,
          tagId,
          tagName: tags.get(tagId),
        });
      }
    }
    return result;
  }

  private async resolveTags(
    organizationId: string,
    tagIds: string[],
  ): Promise<Map<string, string>> {
    const unique = Array.from(new Set(tagIds));
    if (unique.length === 0) {
      return new Map();
    }
    const tags = await this.prisma.contactTag.findMany({
      where: { organizationId, id: { in: unique } },
    });
    if (tags.length !== unique.length) {
      throw new NotFoundDomainError('Tag');
    }
    return new Map(tags.map((t) => [t.id, t.name]));
  }

  private async applyOptIn(
    tx: Prisma.TransactionClient,
    organizationId: string,
    contacts: Array<{ id: string; phoneE164: string }>,
    status: OptInStatus,
  ): Promise<number> {
    const now = new Date();
    const ids = contacts.map((c) => c.id);
    const updated = await tx.contact.updateMany({
      where: { organizationId, id: { in: ids } },
      data: {
        optInStatus: status,
        optedInAt: status === OptInStatus.OPTED_IN ? now : undefined,
        optedOutAt: status === OptInStatus.OPTED_OUT ? now : undefined,
      },
    });
    if (status !== OptInStatus.UNKNOWN) {
      await tx.consentRecord.createMany({
        data: ids.map((contactId) => ({
          contactId,
          channel: ChannelType.WHATSAPP,
          status,
          source: 'bulk_update',
          recordedAt: now,
        })),
      });
    }
    const phones = contacts.map((c) => c.phoneE164);
    if (status === OptInStatus.OPTED_OUT) {
      await tx.suppressionEntry.createMany({
        data: phones.map((phoneE164) => ({
          organizationId,
          phoneE164,
          reason: 'opt_out:bulk_update',
        })),
        skipDuplicates: true,
      });
    } else if (status === OptInStatus.OPTED_IN) {
      await tx.suppressionEntry.deleteMany({
        where: { organizationId, phoneE164: { in: phones } },
      });
    }
    return updated.count;
  }
}
