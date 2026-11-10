import { ContactAttributeDefinition } from '@prisma/client';
import { tryNormalizeContactPhone } from '../contact-phone';
import { coerceAttributeValue, validateAttributesAgainst } from '../contact-attributes.service';
import { IMPORT_CONTACT_FIELDS, ImportContactField, ImportMappingDto } from '../dto/imports.dto';

export interface MappedContactRow {
  phoneE164: string;
  fields: Partial<Record<Exclude<ImportContactField, 'phone'>, string>>;
  attributes: Record<string, unknown>;
}

export type MappedRowResult = { ok: true; row: MappedContactRow } | { ok: false; message: string };

const ATTRIBUTE_PREFIXES = ['attr.', 'attributes.'];

export function describeMappingProblems(mapping: ImportMappingDto): string[] {
  const problems: string[] = [];
  const targets = Object.values(mapping.columns);
  if (!targets.includes('phone')) {
    problems.push('mapping.columns must map one column to phone');
  }
  for (const [column, target] of Object.entries(mapping.columns)) {
    if (typeof target !== 'string' || target.length === 0) {
      problems.push(`column ${column} has an empty target`);
      continue;
    }
    const isField = (IMPORT_CONTACT_FIELDS as readonly string[]).includes(target);
    const isAttribute = ATTRIBUTE_PREFIXES.some(
      (p) => target.startsWith(p) && target.length > p.length,
    );
    if (!isField && !isAttribute) {
      problems.push(`column ${column} targets unknown field ${target}`);
    }
  }
  return problems;
}

function attributeKey(target: string): string | null {
  for (const prefix of ATTRIBUTE_PREFIXES) {
    if (target.startsWith(prefix)) {
      return target.slice(prefix.length);
    }
  }
  return null;
}

// Converts one CSV record into contact data. Row errors are returned, not thrown, so one bad
// phone number never aborts the whole file.
export function mapImportRow(
  record: Record<string, string>,
  mapping: ImportMappingDto,
  definitions: ContactAttributeDefinition[],
  defaultCountry: string,
): MappedRowResult {
  const fields: MappedContactRow['fields'] = {};
  const attributes: Record<string, unknown> = {};
  let rawPhone = '';
  for (const [column, target] of Object.entries(mapping.columns)) {
    const raw = (record[column] ?? '').trim();
    if (raw.length === 0) {
      continue;
    }
    if (target === 'phone') {
      rawPhone = raw;
      continue;
    }
    const key = attributeKey(target);
    if (key) {
      attributes[key] = coerceAttributeValue(
        definitions.find((d) => d.key === key),
        raw,
      );
      continue;
    }
    fields[target as Exclude<ImportContactField, 'phone'>] = raw;
  }
  if (rawPhone.length === 0) {
    return { ok: false, message: 'phone is empty' };
  }
  const phoneE164 = tryNormalizeContactPhone(rawPhone, mapping.defaultCountry ?? defaultCountry);
  if (!phoneE164) {
    return { ok: false, message: `invalid phone number: ${rawPhone}` };
  }
  if (fields.country && !/^[A-Z]{2}$/.test(fields.country)) {
    fields.country = fields.country.toUpperCase().slice(0, 2);
  }
  if (fields.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(fields.email)) {
    return { ok: false, message: `invalid email: ${fields.email}` };
  }
  if (!fields.fullName && (fields.firstName || fields.lastName)) {
    fields.fullName = [fields.firstName, fields.lastName].filter(Boolean).join(' ');
  }
  try {
    validateAttributesAgainst(definitions, attributes);
  } catch (error) {
    const details =
      (error as { details?: { attributes?: Record<string, string> } }).details?.attributes ?? {};
    const summary = Object.entries(details)
      .map(([k, v]) => `${k} ${v}`)
      .join('; ');
    return { ok: false, message: `invalid attributes: ${summary || 'validation failed'}` };
  }
  return { ok: true, row: { phoneE164, fields, attributes } };
}
