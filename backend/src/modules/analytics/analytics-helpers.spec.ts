import { lastFullWeek, parseRange } from './analytics-range';
import { csvEscape, flattenReport, toCsv } from './csv';
import {
  fillBuckets,
  mergeAgentRows,
  messageRates,
  ratio,
  revenueByCurrency,
} from './overview.aggregation';
import { summarizeOverview } from './scheduled-reports.cron';

describe('csv formatting', () => {
  it('escapes quotes, commas, newlines and formula prefixes', () => {
    expect(csvEscape('plain')).toBe('plain');
    expect(csvEscape('a,b')).toBe('"a,b"');
    expect(csvEscape('say "hi"')).toBe('"say ""hi"""');
    expect(csvEscape('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvEscape(null)).toBe('');
    expect(csvEscape(new Date('2026-01-01T00:00:00Z'))).toBe('2026-01-01T00:00:00.000Z');
  });

  it('builds CRLF delimited documents and flattens nested reports', () => {
    expect(toCsv(['a', 'b'], [[1, 'x']])).toBe('a,b\r\n1,x\r\n');
    expect(flattenReport({ a: { b: 1 }, c: [{ d: 2 }] })).toEqual([
      ['a.b', 1],
      ['c[0].d', 2],
    ]);
  });
});

describe('overview aggregation helpers', () => {
  it('computes rates safely', () => {
    expect(ratio(1, 0)).toBe(0);
    expect(ratio(1, 3)).toBe(0.3333);
    expect(messageRates(4, { DELIVERED: 1, READ: 2, FAILED: 1 })).toEqual({
      deliveryRate: 0.75,
      readRate: 0.5,
      failedRate: 0.25,
    });
  });

  it('merges agent rows with names and sorts by resolved', () => {
    const rows = mergeAgentRows(
      [
        { userId: 'a', assigned: 3 },
        { userId: 'b', assigned: 1 },
      ],
      [{ userId: 'b', resolved: 2, avgFirstResponseSeconds: 59.6 }],
      new Map([['a', 'Alice']]),
    );
    expect(rows[0]).toEqual({
      userId: 'b',
      name: 'Unknown user',
      assigned: 1,
      resolved: 2,
      avgFirstResponseSeconds: 60,
    });
    expect(rows[1].name).toBe('Alice');
  });

  it('sums revenue per currency', () => {
    expect(
      revenueByCurrency([
        { currency: 'inr', orders: 2, amount: 100.5 },
        { currency: 'INR', orders: 1, amount: 0.25 },
        { currency: 'USD', orders: 1, amount: 9 },
      ]),
    ).toEqual({
      ordersFromIntegrations: 4,
      amountByCurrency: { INR: 100.75, USD: 9 },
    });
  });

  it('fills empty time buckets', () => {
    const buckets = fillBuckets(
      [{ bucket: new Date('2026-11-02T00:00:00Z'), direction: 'INBOUND', count: 3 }],
      new Date('2026-11-01T00:00:00Z'),
      new Date('2026-11-04T00:00:00Z'),
      'day',
    );
    expect(buckets.map((b) => b.inbound)).toEqual([0, 3, 0]);
  });

  it('parses ranges and computes the last full week', () => {
    expect(() => parseRange({ from: '2026-11-02', to: '2026-11-01' })).toThrow();
    const week = lastFullWeek(new Date('2026-11-25T10:00:00Z'));
    expect(week.from.toISOString()).toBe('2026-11-16T00:00:00.000Z');
    expect(week.to.toISOString()).toBe('2026-11-23T00:00:00.000Z');
  });

  it('summarizes an overview for the weekly report', () => {
    const text = summarizeOverview({
      contacts: { new: 2 },
      conversations: { total: 3, resolved: 1 },
      messages: { inbound: 4, outbound: 5, deliveryRate: 0.8 },
      campaigns: { count: 1, replyRate: 0.5 },
      ai: { runs: 6 },
    } as never);
    expect(text).toContain('New contacts: 2');
    expect(text).toContain('Delivery rate: 80%');
  });
});
