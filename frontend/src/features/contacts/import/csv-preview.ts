// A small RFC 4180 reader for the mapping preview only. The server parses the whole file; this reads
// the first rows so the person can see what each column holds before choosing where it goes.

export interface CsvPreview {
  headers: string[];
  rows: string[][];
  delimiter: string;
}

const PREVIEW_BYTES = 256 * 1024;

export function detectDelimiter(firstLine: string): string {
  const candidates = [',', ';', '\t', '|'];
  let best = ',';
  let bestCount = 0;
  for (const d of candidates) {
    const count = firstLine.split(d).length - 1;
    if (count > bestCount) {
      best = d;
      bestCount = count;
    }
  }
  return best;
}

export function parseCsv(text: string, delimiter: string, maxRows: number): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length && rows.length < maxRows; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        quoted = false;
      } else {
        field += ch;
      }
    } else if (ch === '"' && field === '') {
      quoted = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      if (row.some((v) => v.trim() !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if ((field !== '' || row.length > 0) && rows.length < maxRows) {
    row.push(field);
    if (row.some((v) => v.trim() !== '')) rows.push(row);
  }
  return rows;
}

export async function readPreview(file: File, previewRows = 5): Promise<CsvPreview> {
  const text = (await file.slice(0, PREVIEW_BYTES).text()).replace(/^﻿/, '');
  const delimiter = detectDelimiter(text.split(/\r?\n/, 1)[0] ?? '');
  const [headers = [], ...rows] = parseCsv(text, delimiter, previewRows + 1);
  return { headers: headers.map((h) => h.trim()), rows, delimiter };
}

const FIELD_GUESSES: Array<[RegExp, string]> = [
  [/^(phone|mobile|whatsapp|number|phone ?number|contact ?number|msisdn)$/i, 'phone'],
  [/^(e-?mail|email ?address)$/i, 'email'],
  [/^(first ?name|given ?name)$/i, 'firstName'],
  [/^(last ?name|surname|family ?name)$/i, 'lastName'],
  [/^(name|full ?name|customer ?name)$/i, 'fullName'],
  [/^(city|town)$/i, 'city'],
  [/^(country|country ?code)$/i, 'country'],
  [/^(external ?id|customer ?id|id)$/i, 'externalId'],
  [/^(source)$/i, 'source'],
];

// Suggests a target for a column header; unknown headers default to being skipped.
export function guessTarget(header: string, attributeKeys: string[]): string {
  const h = header.trim();
  for (const [pattern, target] of FIELD_GUESSES) if (pattern.test(h)) return target;
  const key = h.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  return attributeKeys.includes(key) ? `attr.${key}` : '';
}
