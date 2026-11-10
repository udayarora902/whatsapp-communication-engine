export type CsvValue = string | number | boolean | Date | null | undefined;

// Fields that could be interpreted as formulas by spreadsheet software are prefixed with a quote.
export function csvEscape(value: CsvValue): string {
  if (value === null || value === undefined) {
    return '';
  }
  let text = value instanceof Date ? value.toISOString() : String(value);
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function csvLine(values: CsvValue[]): string {
  return `${values.map(csvEscape).join(',')}\r\n`;
}

export function toCsv(headers: string[], rows: CsvValue[][]): string {
  return csvLine(headers) + rows.map(csvLine).join('');
}

// Flattens a nested report into key/value rows using dot notation, so an overview exports as a table.
export function flattenReport(value: unknown, prefix = ''): Array<[string, CsvValue]> {
  const out: Array<[string, CsvValue]> = [];
  if (Array.isArray(value)) {
    value.forEach((item, index) => out.push(...flattenReport(item, `${prefix}[${index}]`)));
    return out;
  }
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      out.push(...flattenReport(child, prefix ? `${prefix}.${key}` : key));
    }
    return out;
  }
  out.push([prefix, value as CsvValue]);
  return out;
}
