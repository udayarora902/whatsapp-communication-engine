import { Injectable } from '@nestjs/common';
import { OptInStatus, Prisma } from '@prisma/client';
import { DomainEventPublisher } from '../../../common/events/domain-event.publisher';
import { EVENTS } from '../../../common/events/event-names';
import { toWaId } from '../contact-phone';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { ImportMappingDto } from '../dto/imports.dto';
import { MappedContactRow } from './import-row-mapper';

export interface BatchWriteResult {
  created: number;
  updated: number;
  skipped: number;
  // New phones that were not created because the plan contact limit was reached.
  limitedPhones: string[];
}

// Persists one batch of mapped rows. New contacts go through createMany so a 500 row batch costs a
// handful of statements; existing ones are updated one by one because each carries different data.
@Injectable()
export class ImportBatchWriter {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: DomainEventPublisher,
  ) {}

  async write(
    organizationId: string,
    rows: MappedContactRow[],
    mapping: ImportMappingDto,
    tagIds: string[],
    source: string,
    capacity: number | null = null,
  ): Promise<BatchWriteResult> {
    const byPhone = new Map<string, MappedContactRow>();
    for (const row of rows) {
      // The first occurrence of a phone in the file wins; later duplicates are counted as skipped.
      if (!byPhone.has(row.phoneE164)) {
        byPhone.set(row.phoneE164, row);
      }
    }
    const phones = Array.from(byPhone.keys());
    const existing = await this.prisma.contact.findMany({
      where: { organizationId, phoneE164: { in: phones } },
      select: { id: true, phoneE164: true, attributes: true, deletedAt: true },
    });
    const existingByPhone = new Map(existing.map((c) => [c.phoneE164, c]));
    const candidates = phones.filter((p) => !existingByPhone.has(p));
    const fresh = capacity === null ? candidates : candidates.slice(0, Math.max(0, capacity));
    const now = new Date();
    const result: BatchWriteResult = {
      created: 0,
      updated: 0,
      skipped: rows.length - phones.length,
      limitedPhones: candidates.slice(fresh.length),
    };

    if (fresh.length > 0) {
      const createResult = await this.prisma.contact.createMany({
        data: fresh.map((phone) => {
          const row = byPhone.get(phone)!;
          return {
            organizationId,
            phoneE164: phone,
            waId: toWaId(phone),
            ...row.fields,
            source: row.fields.source ?? source,
            attributes: row.attributes as Prisma.InputJsonValue,
            optInStatus: mapping.optInStatus ?? OptInStatus.UNKNOWN,
            optedInAt: mapping.optInStatus === OptInStatus.OPTED_IN ? now : undefined,
            optedOutAt: mapping.optInStatus === OptInStatus.OPTED_OUT ? now : undefined,
          };
        }),
        skipDuplicates: true,
      });
      result.created = createResult.count;
    }

    if (mapping.updateExisting) {
      for (const contact of existing) {
        const row = byPhone.get(contact.phoneE164)!;
        const attributes = {
          ...(contact.attributes as Record<string, unknown>),
          ...row.attributes,
        };
        await this.prisma.contact.update({
          where: { id: contact.id },
          data: {
            ...row.fields,
            attributes: attributes as Prisma.InputJsonValue,
            deletedAt: null,
            optInStatus: mapping.optInStatus,
            optedInAt: mapping.optInStatus === OptInStatus.OPTED_IN ? now : undefined,
            optedOutAt: mapping.optInStatus === OptInStatus.OPTED_OUT ? now : undefined,
          },
        });
        result.updated += 1;
      }
    } else {
      result.skipped += existing.length;
    }

    const touched = await this.prisma.contact.findMany({
      where: {
        organizationId,
        phoneE164: { in: mapping.updateExisting ? phones : fresh },
      },
      select: { id: true, phoneE164: true, source: true },
    });
    if (tagIds.length > 0 && touched.length > 0) {
      await this.prisma.contactTagAssignment.createMany({
        data: touched.flatMap((c) => tagIds.map((tagId) => ({ contactId: c.id, tagId }))),
        skipDuplicates: true,
      });
    }
    if (mapping.optInStatus === OptInStatus.OPTED_OUT && touched.length > 0) {
      await this.prisma.suppressionEntry.createMany({
        data: touched.map((c) => ({
          organizationId,
          phoneE164: c.phoneE164,
          reason: 'opt_out:import',
        })),
        skipDuplicates: true,
      });
    }
    const freshSet = new Set(fresh);
    const created = touched.filter((c) => freshSet.has(c.phoneE164));
    // Events are emitted after the batch is committed and off the hot path so listeners never
    // slow the import loop down.
    setImmediate(() => {
      for (const contact of created) {
        this.events.publish(EVENTS.CONTACT_CREATED, organizationId, {
          contactId: contact.id,
          phoneE164: contact.phoneE164,
          source: contact.source,
        });
      }
    });
    return result;
  }
}
