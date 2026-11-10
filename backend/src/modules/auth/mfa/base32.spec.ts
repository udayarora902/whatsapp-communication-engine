import { base32Decode, base32Encode } from './base32';

describe('base32', () => {
  // RFC 4648 section 10 test vectors, without padding.
  const vectors: Array<[string, string]> = [
    ['', ''],
    ['f', 'MY'],
    ['fo', 'MZXQ'],
    ['foo', 'MZXW6'],
    ['foob', 'MZXW6YQ'],
    ['fooba', 'MZXW6YTB'],
    ['foobar', 'MZXW6YTBOI'],
  ];

  it.each(vectors)('encodes %p as %p', (plain, encoded) => {
    expect(base32Encode(Buffer.from(plain))).toBe(encoded);
  });

  it.each(vectors)('decodes back to %p', (plain, encoded) => {
    expect(base32Decode(encoded).toString()).toBe(plain);
  });

  it('ignores padding, spaces, hyphens and case', () => {
    expect(base32Decode('mzxw 6ytb-oi======').toString()).toBe('foobar');
  });

  it('round trips random bytes', () => {
    const bytes = Buffer.from([0, 255, 1, 128, 64, 32, 16, 8, 4, 2, 1, 0, 7]);
    expect(base32Decode(base32Encode(bytes)).equals(bytes)).toBe(true);
  });

  it('rejects characters outside the alphabet', () => {
    expect(() => base32Decode('MZ1W')).toThrow('Invalid base32 character');
  });
});
