export type CsvCell = string | number | boolean | Date | null | undefined;

const NEEDS_QUOTING = /[",\r\n]/;

export function formatCsvCell(value: CsvCell): string {
  if (value === null || value === undefined) {
    return '';
  }
  const text = value instanceof Date ? value.toISOString() : String(value);
  if (NEEDS_QUOTING.test(text) || text.startsWith(' ') || text.endsWith(' ')) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

// Serializes one record as an RFC 4180 line terminated with CRLF.
export function formatCsvRow(cells: CsvCell[]): string {
  return `${cells.map(formatCsvCell).join(',')}\r\n`;
}

export function serializeCsv(headers: string[], rows: CsvCell[][]): string {
  return formatCsvRow(headers) + rows.map(formatCsvRow).join('');
}

// JSON attribute values are flattened to text so spreadsheets can read them.
export function csvCellFromUnknown(value: unknown): CsvCell {
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'object' && !(value instanceof Date)) {
    return JSON.stringify(value);
  }
  return value as CsvCell;
}
