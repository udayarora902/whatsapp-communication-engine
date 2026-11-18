import { formatInformationBits, versionInformationBits } from './qr-bits';
import { alignmentPositions, symbolSize } from './qr-tables';

export type MaskFunction = (x: number, y: number) => boolean;

// The eight data mask patterns, x being the column and y the row.
export const MASKS: readonly MaskFunction[] = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

// Module grid indexed as modules[y][x]. Function modules are tracked so masking and data
// placement skip them.
export class QrMatrix {
  readonly size: number;
  readonly modules: boolean[][];
  readonly isFunction: boolean[][];

  constructor(readonly version: number) {
    this.size = symbolSize(version);
    this.modules = Array.from({ length: this.size }, () =>
      new Array<boolean>(this.size).fill(false),
    );
    this.isFunction = Array.from({ length: this.size }, () =>
      new Array<boolean>(this.size).fill(false),
    );
  }

  clone(): QrMatrix {
    const copy = new QrMatrix(this.version);
    for (let y = 0; y < this.size; y += 1) {
      copy.modules[y] = [...this.modules[y]];
      copy.isFunction[y] = [...this.isFunction[y]];
    }
    return copy;
  }

  drawFunctionPatterns(): void {
    for (let i = 0; i < this.size; i += 1) {
      this.setFunction(6, i, i % 2 === 0);
      this.setFunction(i, 6, i % 2 === 0);
    }
    this.drawFinder(3, 3);
    this.drawFinder(this.size - 4, 3);
    this.drawFinder(3, this.size - 4);
    const positions = alignmentPositions(this.version);
    const last = positions.length - 1;
    positions.forEach((cx, i) => {
      positions.forEach((cy, j) => {
        // Alignment patterns never overlap the three finder corners.
        const overlapsFinder =
          (i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0);
        if (!overlapsFinder) {
          this.drawAlignment(cx, cy);
        }
      });
    });
    // Reserve the format areas now; the real bits are written once the mask is chosen.
    this.drawFormatBits(0);
    this.drawVersionBits();
  }

  drawFormatBits(mask: number): void {
    const bits = formatInformationBits(mask);
    const bit = (i: number) => ((bits >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i += 1) {
      this.setFunction(8, i, bit(i));
    }
    this.setFunction(8, 7, bit(6));
    this.setFunction(8, 8, bit(7));
    this.setFunction(7, 8, bit(8));
    for (let i = 9; i < 15; i += 1) {
      this.setFunction(14 - i, 8, bit(i));
    }
    for (let i = 0; i < 8; i += 1) {
      this.setFunction(this.size - 1 - i, 8, bit(i));
    }
    for (let i = 8; i < 15; i += 1) {
      this.setFunction(8, this.size - 15 + i, bit(i));
    }
    // The dark module next to the bottom left finder is always set.
    this.setFunction(8, this.size - 8, true);
  }

  drawVersionBits(): void {
    if (this.version < 7) {
      return;
    }
    const bits = versionInformationBits(this.version);
    for (let i = 0; i < 18; i += 1) {
      const dark = ((bits >>> i) & 1) === 1;
      const a = this.size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      this.setFunction(a, b, dark);
      this.setFunction(b, a, dark);
    }
  }

  // Places codeword bits in the two column zigzag from the bottom right, skipping column 6.
  drawCodewords(codewords: readonly number[]): void {
    let bitIndex = 0;
    const totalBits = codewords.length * 8;
    for (let right = this.size - 1; right >= 1; right -= 2) {
      if (right === 6) {
        right = 5;
      }
      const upward = ((right + 1) & 2) === 0;
      for (let vert = 0; vert < this.size; vert += 1) {
        const y = upward ? this.size - 1 - vert : vert;
        for (let j = 0; j < 2; j += 1) {
          const x = right - j;
          if (!this.isFunction[y][x] && bitIndex < totalBits) {
            const byte = codewords[bitIndex >>> 3];
            this.modules[y][x] = ((byte >>> (7 - (bitIndex & 7))) & 1) === 1;
            bitIndex += 1;
          }
        }
      }
    }
  }

  applyMask(mask: number): void {
    const fn = MASKS[mask];
    for (let y = 0; y < this.size; y += 1) {
      for (let x = 0; x < this.size; x += 1) {
        if (!this.isFunction[y][x] && fn(x, y)) {
          this.modules[y][x] = !this.modules[y][x];
        }
      }
    }
  }

  private drawFinder(cx: number, cy: number): void {
    for (let dy = -4; dy <= 4; dy += 1) {
      for (let dx = -4; dx <= 4; dx += 1) {
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || y < 0 || x >= this.size || y >= this.size) {
          continue;
        }
        const distance = Math.max(Math.abs(dx), Math.abs(dy));
        this.setFunction(x, y, distance !== 2 && distance !== 4);
      }
    }
  }

  private drawAlignment(cx: number, cy: number): void {
    for (let dy = -2; dy <= 2; dy += 1) {
      for (let dx = -2; dx <= 2; dx += 1) {
        this.setFunction(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    }
  }

  private setFunction(x: number, y: number, dark: boolean): void {
    this.modules[y][x] = dark;
    this.isFunction[y][x] = true;
  }
}
