import { chunk, formatMetaPrice, toMinorUnits } from './catalog-money';

describe('catalog money helpers', () => {
  it('parses decimal strings into minor units without float drift', () => {
    expect(toMinorUnits('1999.00', 'INR')).toBe(199900);
    expect(toMinorUnits('0.29', 'INR')).toBe(29);
    expect(toMinorUnits('19.9', 'USD')).toBe(1990);
    expect(toMinorUnits('19.995', 'USD')).toBe(2000);
    expect(toMinorUnits('7', 'INR')).toBe(700);
    expect(toMinorUnits('1500', 'JPY')).toBe(1500);
    expect(toMinorUnits('1.234', 'KWD')).toBe(1234);
    expect(toMinorUnits(12.5, 'INR')).toBe(1250);
    expect(toMinorUnits('abc', 'INR')).toBeNull();
    expect(toMinorUnits(null, 'INR')).toBeNull();
  });

  it('formats prices the way Meta expects', () => {
    expect(formatMetaPrice(199900, 'INR')).toBe('1999.00 INR');
    expect(formatMetaPrice(5, 'inr')).toBe('0.05 INR');
    expect(formatMetaPrice(1990, 'USD')).toBe('19.90 USD');
    expect(formatMetaPrice(1500, 'JPY')).toBe('1500 JPY');
    expect(formatMetaPrice(1234, 'KWD')).toBe('1.234 KWD');
  });

  it('chunks into fixed size batches', () => {
    const items = Array.from({ length: 2501 }, (_, i) => i);
    const chunks = chunk(items, 1000);
    expect(chunks.map((c) => c.length)).toEqual([1000, 1000, 501]);
    expect(chunks[2][0]).toBe(2000);
    expect(chunk([], 1000)).toEqual([]);
    expect(() => chunk(items, 0)).toThrow();
  });
});
