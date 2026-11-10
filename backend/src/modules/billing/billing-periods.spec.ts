import { BillingInterval } from '@prisma/client';
import { periodKey } from '../../common/utils/slug';
import { addInterval, isValidPeriodKey, parsePeriodKey, recentPeriodKeys } from './billing-periods';
import { formatInvoiceNumber, parseInvoiceNumber } from './invoice-number';

describe('period keys', () => {
  it('uses the UTC month', () => {
    expect(periodKey(new Date('2026-12-31T23:30:00-05:00'))).toBe('2027-01');
    expect(periodKey(new Date('2026-03-01T00:00:00Z'))).toBe('2026-03');
  });

  it('validates and parses keys into ranges', () => {
    expect(isValidPeriodKey('2026-11')).toBe(true);
    expect(isValidPeriodKey('2026-13')).toBe(false);
    const range = parsePeriodKey('2026-12');
    expect(range.start.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(range.end.toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(() => parsePeriodKey('nope')).toThrow();
  });

  it('lists recent periods newest first across year boundaries', () => {
    expect(recentPeriodKeys(3, new Date('2026-02-10T00:00:00Z'))).toEqual([
      '2026-02',
      '2026-01',
      '2025-12',
    ]);
  });

  it('adds intervals while clamping the day of month', () => {
    expect(
      addInterval(new Date('2026-01-31T10:00:00Z'), BillingInterval.MONTHLY).toISOString(),
    ).toBe('2026-02-28T10:00:00.000Z');
    expect(
      addInterval(new Date('2028-02-29T00:00:00Z'), BillingInterval.ANNUAL).toISOString(),
    ).toBe('2029-02-28T00:00:00.000Z');
  });
});

describe('invoice numbers', () => {
  it('formats and parses QR-YYYY-NNNNNN', () => {
    expect(formatInvoiceNumber(2026, 1)).toBe('QR-2026-000001');
    expect(formatInvoiceNumber(2026, 1234567n)).toBe('QR-2026-1234567');
    expect(parseInvoiceNumber('QR-2026-000042')).toEqual({ year: 2026, sequence: 42 });
    expect(parseInvoiceNumber('INV-1')).toBeNull();
  });
});
