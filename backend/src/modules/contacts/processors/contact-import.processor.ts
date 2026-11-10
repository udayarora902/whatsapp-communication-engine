import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { ImportStatus, Prisma } from '@prisma/client';
import { Job, UnrecoverableError } from 'bullmq';
import { plainToInstance } from 'class-transformer';
import { QUEUES } from '../../../infra/queue/queue-names';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { StorageService } from '../../../infra/storage/storage.service';
import { BillingService } from '../../billing/billing.service';
import { UsageService } from '../../billing/usage.service';
import { ContactAttributesService } from '../contact-attributes.service';
import { ContactImportJobData } from '../contact-imports.service';
import { ContactsService } from '../contacts.service';
import { parseCsvWithHeaders, rowToRecord } from '../csv/csv-parser';
import {
  IMPORT_BATCH_SIZE,
  IMPORT_MAX_STORED_ERRORS,
  ImportMappingDto,
  ImportRowError,
} from '../dto/imports.dto';
import { TagsService } from '../tags.service';
import { ImportBatchWriter } from './../import/import-batch-writer';
import { mapImportRow, MappedContactRow } from './../import/import-row-mapper';

const PLAN_LIMIT_MESSAGE = 'PLAN_LIMIT: the plan contact limit has been reached';

export interface ImportSummary {
  totalRows: number;
  importedRows: number;
  failedRows: number;
  status: ImportStatus;
}

@Processor(QUEUES.CONTACT_IMPORT, { concurrency: 2 })
export class ContactImportProcessor extends WorkerHost {
  private readonly logger = new Logger(ContactImportProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly usage: UsageService,
    private readonly attributes: ContactAttributesService,
    private readonly contacts: ContactsService,
    private readonly tags: TagsService,
    private readonly writer: ImportBatchWriter,
    private readonly billing: BillingService,
  ) {
    super();
  }

  async process(job: Job<ContactImportJobData>): Promise<ImportSummary> {
    const { importId, organizationId } = job.data;
    const record = await this.prisma.contactImport.findFirst({
      where: { id: importId, organizationId },
    });
    if (!record) {
      throw new UnrecoverableError(`Contact import ${importId} not found`);
    }
    // A retried job after a crash must not import the file twice.
    if (record.status === ImportStatus.COMPLETED || record.status === ImportStatus.FAILED) {
      return {
        totalRows: record.totalRows,
        importedRows: record.importedRows,
        failedRows: record.failedRows,
        status: record.status,
      };
    }
    await this.prisma.contactImport.update({
      where: { id: record.id },
      data: { status: ImportStatus.PROCESSING },
    });
    try {
      const summary = await this.run(organizationId, record.id, record.fileKey, record.mapping);
      await this.prisma.contactImport.update({
        where: { id: record.id },
        data: { status: ImportStatus.COMPLETED, finishedAt: new Date() },
      });
      return { ...summary, status: ImportStatus.COMPLETED };
    } catch (error) {
      this.logger.error(`Contact import ${importId} failed: ${(error as Error).message}`);
      await this.prisma.contactImport.update({
        where: { id: record.id },
        data: {
          status: ImportStatus.FAILED,
          finishedAt: new Date(),
          errors: [
            { row: 0, message: sanitize((error as Error).message) },
          ] as unknown as Prisma.InputJsonValue,
        },
      });
      throw new UnrecoverableError((error as Error).message);
    }
  }

  private async run(
    organizationId: string,
    importId: string,
    fileKey: string,
    rawMapping: Prisma.JsonValue,
  ): Promise<Omit<ImportSummary, 'status'>> {
    this.storage.assertTenantKey(organizationId, fileKey);
    const mapping = plainToInstance(ImportMappingDto, rawMapping as object);
    const buffer = await this.storage.get(fileKey);
    const { headers, rows } = parseCsvWithHeaders(buffer, { delimiter: mapping.delimiter });
    const missing = Object.keys(mapping.columns).filter((c) => !headers.includes(c));
    if (missing.length > 0) {
      throw new Error(`CSV is missing mapped columns: ${missing.join(', ')}`);
    }
    const [definitions, defaultCountry, tags] = await Promise.all([
      this.attributes.list(organizationId),
      this.contacts.organizationCountry(organizationId),
      this.tags.ensureByNames(organizationId, mapping.tagNames ?? []),
    ]);
    const tagIds = tags.map((t) => t.id);
    // Capacity is checked once up front and decremented per batch, so the import stops creating
    // contacts exactly at the plan limit while updates of existing contacts continue.
    const activeContacts = await this.prisma.contact.count({
      where: { organizationId, deletedAt: null },
    });
    let capacity = await this.billing.remainingCapacity(organizationId, 'contacts', activeContacts);
    await this.prisma.contactImport.update({
      where: { id: importId },
      data: { totalRows: rows.length },
    });

    const errors: ImportRowError[] = [];
    let imported = 0;
    let failed = 0;
    let batch: MappedContactRow[] = [];
    let batchRows: number[] = [];
    const flush = async (): Promise<void> => {
      if (batch.length === 0) {
        return;
      }
      const result = await this.writer.write(
        organizationId,
        batch,
        mapping,
        tagIds,
        'import',
        capacity,
      );
      imported += result.created + result.updated;
      if (capacity !== null) {
        capacity = Math.max(0, capacity - result.created);
      }
      if (result.limitedPhones.length > 0) {
        const limited = new Set(result.limitedPhones);
        batch.forEach((row, i) => {
          if (!limited.has(row.phoneE164)) {
            return;
          }
          failed += 1;
          if (errors.length < IMPORT_MAX_STORED_ERRORS) {
            errors.push({ row: batchRows[i], message: PLAN_LIMIT_MESSAGE });
          }
          // Only the first occurrence of a phone counts; later duplicates are already skipped.
          limited.delete(row.phoneE164);
        });
      }
      batch = [];
      batchRows = [];
      await this.prisma.contactImport.update({
        where: { id: importId },
        data: {
          importedRows: imported,
          failedRows: failed,
          errors: errors as unknown as Prisma.InputJsonValue,
        },
      });
    };

    for (let index = 0; index < rows.length; index += 1) {
      const mapped = mapImportRow(
        rowToRecord(headers, rows[index]),
        mapping,
        definitions,
        defaultCountry,
      );
      if (!mapped.ok) {
        failed += 1;
        if (errors.length < IMPORT_MAX_STORED_ERRORS) {
          errors.push({ row: index + 2, message: mapped.message });
        }
        continue;
      }
      batch.push(mapped.row);
      batchRows.push(index + 2);
      if (batch.length >= IMPORT_BATCH_SIZE) {
        await flush();
      }
    }
    await flush();
    await this.prisma.contactImport.update({
      where: { id: importId },
      data: {
        importedRows: imported,
        failedRows: failed,
        errors: errors as unknown as Prisma.InputJsonValue,
      },
    });
    await this.billing.forgetCount(organizationId, 'contacts');
    if (imported > 0) {
      await this.usage.record({
        organizationId,
        meter: 'CONTACTS_IMPORTED',
        quantity: imported,
        referenceType: 'contact_import',
        referenceId: importId,
        idempotencyKey: `contact-import:${importId}`,
      });
    }
    return { totalRows: rows.length, importedRows: imported, failedRows: failed };
  }
}

function sanitize(message: string): string {
  return message.replace(/\s+/g, ' ').slice(0, 500);
}
