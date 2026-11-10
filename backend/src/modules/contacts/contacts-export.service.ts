import { Injectable } from '@nestjs/common';
import { Response } from 'express';
import { ContactAttributesService } from './contact-attributes.service';
import { ContactFilters, ContactWithTags } from './contact-filters';
import { ContactsQueryService } from './contacts-query.service';
import { csvCellFromUnknown, CsvCell, formatCsvRow } from './csv/csv-writer';

export const EXPORT_MAX_ROWS = 200000;
const EXPORT_BATCH_SIZE = 1000;

const BASE_COLUMNS = [
  'id',
  'phoneE164',
  'waId',
  'email',
  'firstName',
  'lastName',
  'fullName',
  'externalId',
  'source',
  'locale',
  'timezone',
  'city',
  'country',
  'optInStatus',
  'optedInAt',
  'optedOutAt',
  'lastSeenAt',
  'lastMessageAt',
  'lifetimeValue',
  'orderCount',
  'lastOrderId',
  'lastOrderAt',
  'createdAt',
  'updatedAt',
  'tags',
] as const;

@Injectable()
export class ContactsExportService {
  constructor(
    private readonly query: ContactsQueryService,
    private readonly attributes: ContactAttributesService,
  ) {}

  // Rows are streamed as they are read so memory stays flat for large exports. Attribute columns
  // come from the organization's definitions so the header is stable between exports.
  async streamCsv(organizationId: string, filters: ContactFilters, res: Response): Promise<number> {
    const definitions = await this.attributes.listCached(organizationId);
    const attributeKeys = definitions.map((d) => d.key);
    const where = await this.query.buildWhere(organizationId, filters);
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="contacts-${stamp}.csv"`);
    res.setHeader('Cache-Control', 'no-store');
    await write(res, formatCsvRow([...BASE_COLUMNS, ...attributeKeys.map((k) => `attr.${k}`)]));
    let count = 0;
    for await (const batch of this.query.iterateByIdCursor(where, {
      batchSize: EXPORT_BATCH_SIZE,
      maxRows: EXPORT_MAX_ROWS,
    })) {
      const chunk = batch.map((contact) => formatCsvRow(toRow(contact, attributeKeys))).join('');
      await write(res, chunk);
      count += batch.length;
    }
    res.end();
    return count;
  }
}

function toRow(contact: ContactWithTags, attributeKeys: string[]): CsvCell[] {
  const attributes =
    contact.attributes &&
    typeof contact.attributes === 'object' &&
    !Array.isArray(contact.attributes)
      ? (contact.attributes as Record<string, unknown>)
      : {};
  const base: CsvCell[] = BASE_COLUMNS.map((column) => {
    if (column === 'tags') {
      return contact.tagAssignments.map((a) => a.tag.name).join('|');
    }
    if (column === 'lifetimeValue') {
      return contact.lifetimeValue.toString();
    }
    return csvCellFromUnknown(contact[column]);
  });
  return [...base, ...attributeKeys.map((key) => csvCellFromUnknown(attributes[key]))];
}

// Express responses apply backpressure through the return value of write; waiting for drain keeps
// a slow client from buffering the whole export in memory.
function write(res: Response, chunk: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const ok = res.write(chunk, (error) => (error ? reject(error) : undefined));
    if (ok) {
      resolve();
    } else {
      res.once('drain', () => resolve());
    }
  });
}
