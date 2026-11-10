export interface CsvParseOptions {
  delimiter?: string;
  maxRows?: number;
}

export interface CsvDocument {
  headers: string[];
  rows: string[][];
}

const BOM = '﻿';

// RFC 4180 parser: quoted fields may contain delimiters, quotes (doubled) and line breaks.
// It accepts CRLF and LF line endings and strips a leading UTF-8 byte order mark.
export function parseCsv(input: string | Buffer, options: CsvParseOptions = {}): string[][] {
  const delimiter = options.delimiter ?? ',';
  const text = Buffer.isBuffer(input) ? input.toString('utf8') : input;
  const source = text.startsWith(BOM) ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let i = 0;
  const length = source.length;

  const endField = (): void => {
    row.push(field);
    field = '';
  };
  const endRow = (): void => {
    endField();
    rows.push(row);
    row = [];
  };

  while (i < length) {
    const ch = source[i];
    if (inQuotes) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      i += 1;
      continue;
    }
    if (ch === delimiter) {
      endField();
      i += 1;
      continue;
    }
    if (ch === '\r') {
      if (source[i + 1] === '\n') {
        i += 1;
      }
      endRow();
      i += 1;
      if (options.maxRows !== undefined && rows.length >= options.maxRows) {
        return rows;
      }
      continue;
    }
    if (ch === '\n') {
      endRow();
      i += 1;
      if (options.maxRows !== undefined && rows.length >= options.maxRows) {
        return rows;
      }
      continue;
    }
    field += ch;
    i += 1;
  }
  // A trailing newline produces no extra row, but a final unterminated row is kept.
  if (field.length > 0 || row.length > 0) {
    endRow();
  }
  return rows.filter((r) => !(r.length === 1 && r[0] === ''));
}

export function parseCsvWithHeaders(
  input: string | Buffer,
  options: CsvParseOptions = {},
): CsvDocument {
  const rows = parseCsv(input, options);
  if (rows.length === 0) {
    return { headers: [], rows: [] };
  }
  const [headerRow, ...body] = rows;
  const headers = headerRow.map((h) => h.trim());
  return { headers, rows: body };
}

export function rowToRecord(headers: string[], row: string[]): Record<string, string> {
  const record: Record<string, string> = {};
  headers.forEach((header, index) => {
    if (header.length > 0) {
      record[header] = row[index] ?? '';
    }
  });
  return record;
}
