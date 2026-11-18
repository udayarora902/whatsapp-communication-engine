import { encodeDataCodewords, formatInformationBits, versionInformationBits } from './qr-bits';
import { encodeQr } from './qr-encoder';
import { QrMatrix } from './qr-matrix';
import { reedSolomonRemainder } from './reed-solomon';
import { renderQrSvg, QR_QUIET_ZONE } from './qr-svg';
import { byteCapacity, selectVersion, totalDataCodewords } from './qr-tables';

function finderAt(modules: boolean[][], left: number, top: number): boolean {
  for (let dy = 0; dy < 7; dy += 1) {
    for (let dx = 0; dx < 7; dx += 1) {
      const ring = Math.max(Math.abs(dx - 3), Math.abs(dy - 3));
      if (modules[top + dy][left + dx] !== (ring !== 2)) {
        return false;
      }
    }
  }
  return true;
}

// Reads the first copy of the format information back from the symbol.
function readFormatBits(modules: boolean[][]): number {
  const coords: Array<[number, number]> = [];
  for (let i = 0; i <= 5; i += 1) coords.push([8, i]);
  coords.push([8, 7], [8, 8], [7, 8]);
  for (let i = 9; i < 15; i += 1) coords.push([14 - i, 8]);
  return coords.reduce((acc, [x, y], i) => acc | ((modules[y][x] ? 1 : 0) << i), 0);
}

function readSecondFormatBits(modules: boolean[][]): number {
  const size = modules.length;
  let bits = 0;
  for (let i = 0; i < 8; i += 1) bits |= (modules[8][size - 1 - i] ? 1 : 0) << i;
  for (let i = 8; i < 15; i += 1) bits |= (modules[size - 15 + i][8] ? 1 : 0) << i;
  return bits;
}

describe('QR tables', () => {
  it('selects the smallest version that fits the byte payload at level M', () => {
    expect(byteCapacity(1)).toBe(14);
    expect(byteCapacity(2)).toBe(26);
    expect(byteCapacity(7)).toBe(122);
    expect(byteCapacity(10)).toBe(213);
    expect(selectVersion(14)).toBe(1);
    expect(selectVersion(15)).toBe(2);
    expect(selectVersion(122)).toBe(7);
    expect(selectVersion(213)).toBe(10);
    expect(() => selectVersion(214)).toThrow('too long');
  });

  it('knows the data codeword totals', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(totalDataCodewords)).toEqual([
      16, 28, 44, 64, 86, 108, 124, 154, 182, 216,
    ]);
  });
});

describe('Reed-Solomon', () => {
  it('produces the published error correction codewords for HELLO WORLD 1-M', () => {
    const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
    expect(reedSolomonRemainder(data, 10)).toEqual([196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
  });
});

describe('QR bit encoding', () => {
  it('writes the byte mode header, payload and alternating pad bytes', () => {
    const codewords = encodeDataCodewords(new TextEncoder().encode('hello'), 1);
    expect(codewords).toHaveLength(16);
    expect(codewords.slice(0, 2)).toEqual([0x40, 0x56]);
    expect(codewords.slice(7, 11)).toEqual([0xec, 0x11, 0xec, 0x11]);
  });

  it('computes level M format information', () => {
    expect(formatInformationBits(0)).toBe(0b101010000010010);
    expect(formatInformationBits(1)).toBe(0b101000100100101);
    expect(formatInformationBits(5)).toBe(0b100000011001110);
    expect(formatInformationBits(7)).toBe(0b100101010100000);
  });

  it('computes version information for versions 7 to 10', () => {
    expect(versionInformationBits(7)).toBe(0x07c94);
    expect(versionInformationBits(8)).toBe(0x085bc);
    expect(versionInformationBits(9)).toBe(0x09a99);
    expect(versionInformationBits(10)).toBe(0x0a4d3);
  });
});

describe('QR symbol', () => {
  it('draws finder patterns, timing patterns, the dark module and format bits', () => {
    const code = encodeQr('https://example.com', { mask: 0 });
    const { modules, size } = code;
    expect(code.version).toBe(2);
    expect(size).toBe(25);
    expect(finderAt(modules, 0, 0)).toBe(true);
    expect(finderAt(modules, size - 7, 0)).toBe(true);
    expect(finderAt(modules, 0, size - 7)).toBe(true);
    for (let i = 8; i < size - 8; i += 1) {
      expect(modules[6][i]).toBe(i % 2 === 0);
      expect(modules[i][6]).toBe(i % 2 === 0);
    }
    expect(modules[size - 8][8]).toBe(true);
    expect(readFormatBits(modules)).toBe(0b101010000010010);
    expect(readSecondFormatBits(modules)).toBe(0b101010000010010);
  });

  it('places an alignment pattern from version 2', () => {
    const { modules } = encodeQr('https://example.com');
    expect(modules[18][18]).toBe(true);
    expect(modules[17][18]).toBe(false);
    expect(modules[16][18]).toBe(true);
  });

  it('writes both copies of the version information from version 7', () => {
    const code = encodeQr('x'.repeat(110));
    expect(code.version).toBe(7);
    const bits = versionInformationBits(7);
    for (let i = 0; i < 18; i += 1) {
      const dark = ((bits >>> i) & 1) === 1;
      const a = code.size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      expect(code.modules[b][a]).toBe(dark);
      expect(code.modules[a][b]).toBe(dark);
    }
  });

  it('chooses a mask automatically and records it in the format bits', () => {
    const code = encodeQr('https://wa.me/15551234567?text=hello');
    expect(code.mask).toBeGreaterThanOrEqual(0);
    expect(code.mask).toBeLessThan(8);
    expect(readFormatBits(code.modules)).toBe(formatInformationBits(code.mask));
  });

  it('marks every function module of a reserved matrix', () => {
    const matrix = new QrMatrix(1);
    matrix.drawFunctionPatterns();
    const reserved = matrix.isFunction.flat().filter(Boolean).length;
    // 441 modules minus 208 data and error correction bits in a version 1 symbol.
    expect(441 - reserved).toBe(208);
  });
});

describe('QR SVG', () => {
  it('includes the quiet zone in the dimensions', () => {
    const code = encodeQr('hello');
    const svg = renderQrSvg(code, { modulePixels: 4 });
    const dimension = code.size + QR_QUIET_ZONE * 2;
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg).toContain(`width="${dimension * 4}" height="${dimension * 4}"`);
    expect(svg).toContain(`viewBox="0 0 ${dimension} ${dimension}"`);
    expect(svg.endsWith('</svg>')).toBe(true);
  });

  it('ignores colors that are not hex', () => {
    const svg = renderQrSvg(encodeQr('a'), { dark: 'red"/><script>' });
    expect(svg).not.toContain('script');
    expect(svg).toContain('fill="#000000"');
  });
});
