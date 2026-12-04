'use client';

import { Select } from '@/components/ui/input';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import type { AttributeDefinition } from '../types';
import type { CsvPreview } from './csv-preview';

export const CONTACT_FIELDS: Array<[string, string]> = [
  ['phone', 'Phone (required)'],
  ['fullName', 'Full name'],
  ['firstName', 'First name'],
  ['lastName', 'Last name'],
  ['email', 'Email'],
  ['city', 'City'],
  ['country', 'Country code'],
  ['externalId', 'External id'],
  ['source', 'Source'],
  ['locale', 'Language'],
  ['timezone', 'Timezone'],
];

export const CUSTOM = 'custom';

export function customKey(header: string): string {
  const key = header.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return /^[a-z]/.test(key) ? key.slice(0, 64) : `col_${key}`.slice(0, 64);
}

interface Props {
  preview: CsvPreview;
  mapping: string[];
  onChange: (index: number, target: string) => void;
  definitions: AttributeDefinition[];
  duplicates: Set<string>;
}

// One row per CSV column: the header, a sample of its values, and where it should go.
export function ColumnMapper({ preview, mapping, onChange, definitions, duplicates }: Props) {
  return (
    <div className="grid gap-4">
      <Table className="table-fixed">
        <THead>
          <tr>
            <Th className="w-1/4">Column</Th>
            <Th>Sample values</Th>
            <Th className="w-64">Save as</Th>
          </tr>
        </THead>
        <TBody>
          {preview.headers.map((header, i) => {
            const target = mapping[i] ?? '';
            const dup = target !== '' && target !== CUSTOM && duplicates.has(target);
            return (
              <Tr key={`${header}-${i}`}>
                <Td className="run-in truncate" title={header}>
                  {header || `Column ${i + 1}`}
                </Td>
                <Td className="truncate text-ink-soft">
                  {preview.rows
                    .slice(0, 3)
                    .map((r) => r[i] ?? '')
                    .filter(Boolean)
                    .join(', ') || <span className="text-ink-muted">empty</span>}
                </Td>
                <Td>
                  <Select
                    aria-label={`Save column ${header || i + 1} as`}
                    aria-invalid={dup || undefined}
                    value={target}
                    onChange={(e) => onChange(i, e.target.value)}
                  >
                    <option value="">Skip this column</option>
                    <optgroup label="Contact fields">
                      {CONTACT_FIELDS.map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Attributes">
                      {definitions.map((d) => (
                        <option key={d.key} value={`attr.${d.key}`}>
                          {d.label}
                        </option>
                      ))}
                      <option value={CUSTOM}>New attribute: {customKey(header || `column_${i + 1}`)}</option>
                    </optgroup>
                  </Select>
                  {dup ? <p className="mt-1 text-2xs font-medium text-critical">Another column already goes here</p> : null}
                </Td>
              </Tr>
            );
          })}
        </TBody>
      </Table>
      <div className="grid gap-1">
        <h3 className="label-caps">First rows of the file</h3>
        <Table>
          <THead>
            <tr>
              {preview.headers.map((h, i) => (
                <Th key={i} className="whitespace-nowrap">
                  {h || `Column ${i + 1}`}
                </Th>
              ))}
            </tr>
          </THead>
          <TBody>
            {preview.rows.map((row, r) => (
              <Tr key={r}>
                {preview.headers.map((_, i) => (
                  <Td key={i} className="max-w-48 truncate whitespace-nowrap text-ink-soft">
                    {row[i] ?? ''}
                  </Td>
                ))}
              </Tr>
            ))}
          </TBody>
        </Table>
      </div>
    </div>
  );
}
