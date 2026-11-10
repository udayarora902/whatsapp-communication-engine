import { parseCsv, parseCsvWithHeaders, rowToRecord } from './csv-parser';
import { formatCsvRow, serializeCsv } from './csv-writer';

describe('csv parser', () => {
  it('parses simple rows with LF endings', () => {
    expect(parseCsv('a,b,c\n1,2,3\n')).toEqual([
      ['a', 'b', 'c'],
      ['1', '2', '3'],
    ]);
  });

  it('parses CRLF endings and a final row without newline', () => {
    expect(parseCsv('a,b\r\n1,2\r\n3,4')).toEqual([
      ['a', 'b'],
      ['1', '2'],
      ['3', '4'],
    ]);
  });

  it('handles quoted fields with embedded commas, quotes and newlines', () => {
    const input = 'name,note\n"Doe, Jane","She said ""hi""\nthen left"\n';
    expect(parseCsv(input)).toEqual([
      ['name', 'note'],
      ['Doe, Jane', 'She said "hi"\nthen left'],
    ]);
  });

  it('strips a UTF-8 byte order mark', () => {
    const buffer = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from('phone,name\n+911234,Al\n'),
    ]);
    const doc = parseCsvWithHeaders(buffer);
    expect(doc.headers).toEqual(['phone', 'name']);
    expect(doc.rows).toEqual([['+911234', 'Al']]);
  });

  it('keeps empty fields and skips blank lines', () => {
    expect(parseCsv('a,,c\n\n,,\n')).toEqual([
      ['a', '', 'c'],
      ['', '', ''],
    ]);
  });

  it('supports a custom delimiter and maxRows', () => {
    expect(parseCsv('a;b\n1;2\n3;4\n', { delimiter: ';', maxRows: 2 })).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('maps rows to records by header', () => {
    const doc = parseCsvWithHeaders(' phone , name\n1,Al\n');
    expect(doc.headers).toEqual(['phone', 'name']);
    expect(rowToRecord(doc.headers, doc.rows[0])).toEqual({ phone: '1', name: 'Al' });
  });

  it('round trips through the writer', () => {
    const rows = [
      ['x,y', 'quote "q"'],
      ['multi\nline', ''],
    ];
    const text = serializeCsv(['a', 'b'], rows);
    expect(text.startsWith('a,b\r\n')).toBe(true);
    expect(parseCsv(text)).toEqual([['a', 'b'], ...rows]);
  });

  it('formats dates and null cells', () => {
    const line = formatCsvRow([new Date('2024-01-02T03:04:05.000Z'), null, 5, true]);
    expect(line).toBe('2024-01-02T03:04:05.000Z,,5,true\r\n');
  });
});
