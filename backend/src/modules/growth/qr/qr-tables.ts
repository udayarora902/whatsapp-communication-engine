import { ValidationDomainError } from '../../../common/errors/domain.errors';

export const MIN_VERSION = 1;
export const MAX_VERSION = 10;

export interface EcBlockLayout {
  ecCodewordsPerBlock: number;
  // Each group lists how many blocks it has and how many data codewords each block carries.
  groups: Array<{ blocks: number; dataCodewords: number }>;
}

// Error correction level M block structure for versions 1 to 10 (ISO/IEC 18004 table 9).
const LEVEL_M_BLOCKS: Record<number, EcBlockLayout> = {
  1: { ecCodewordsPerBlock: 10, groups: [{ blocks: 1, dataCodewords: 16 }] },
  2: { ecCodewordsPerBlock: 16, groups: [{ blocks: 1, dataCodewords: 28 }] },
  3: { ecCodewordsPerBlock: 26, groups: [{ blocks: 1, dataCodewords: 44 }] },
  4: { ecCodewordsPerBlock: 18, groups: [{ blocks: 2, dataCodewords: 32 }] },
  5: { ecCodewordsPerBlock: 24, groups: [{ blocks: 2, dataCodewords: 43 }] },
  6: { ecCodewordsPerBlock: 16, groups: [{ blocks: 4, dataCodewords: 27 }] },
  7: { ecCodewordsPerBlock: 18, groups: [{ blocks: 4, dataCodewords: 31 }] },
  8: {
    ecCodewordsPerBlock: 22,
    groups: [
      { blocks: 2, dataCodewords: 38 },
      { blocks: 2, dataCodewords: 39 },
    ],
  },
  9: {
    ecCodewordsPerBlock: 22,
    groups: [
      { blocks: 3, dataCodewords: 36 },
      { blocks: 2, dataCodewords: 37 },
    ],
  },
  10: {
    ecCodewordsPerBlock: 26,
    groups: [
      { blocks: 4, dataCodewords: 43 },
      { blocks: 1, dataCodewords: 44 },
    ],
  },
};

// Centre coordinates of alignment patterns per version (ISO/IEC 18004 annex E).
const ALIGNMENT_POSITIONS: Record<number, number[]> = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
  7: [6, 22, 38],
  8: [6, 24, 42],
  9: [6, 26, 46],
  10: [6, 28, 50],
};

export function blockLayout(version: number): EcBlockLayout {
  const layout = LEVEL_M_BLOCKS[version];
  if (!layout) {
    throw new ValidationDomainError(`QR version ${version} is not supported`);
  }
  return layout;
}

export function alignmentPositions(version: number): number[] {
  return ALIGNMENT_POSITIONS[version] ?? [];
}

export function symbolSize(version: number): number {
  return version * 4 + 17;
}

export function totalDataCodewords(version: number): number {
  return blockLayout(version).groups.reduce((sum, g) => sum + g.blocks * g.dataCodewords, 0);
}

// Byte mode uses an 8 bit character count up to version 9 and 16 bits from version 10.
export function byteCountIndicatorBits(version: number): number {
  return version <= 9 ? 8 : 16;
}

export function byteCapacity(version: number): number {
  const bits = totalDataCodewords(version) * 8 - 4 - byteCountIndicatorBits(version);
  return Math.floor(bits / 8);
}

export function selectVersion(byteLength: number): number {
  for (let version = MIN_VERSION; version <= MAX_VERSION; version += 1) {
    if (byteLength <= byteCapacity(version)) {
      return version;
    }
  }
  throw new ValidationDomainError('Content is too long for a QR code', {
    maxBytes: byteCapacity(MAX_VERSION),
    actualBytes: byteLength,
  });
}
