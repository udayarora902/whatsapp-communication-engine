import { reedSolomonRemainder } from './reed-solomon';
import { blockLayout, byteCountIndicatorBits, totalDataCodewords } from './qr-tables';

const BYTE_MODE_INDICATOR = 0b0100;
const PAD_BYTES = [0xec, 0x11];
// Level M is encoded as 00 in the two error correction bits of the format information.
const LEVEL_M_FORMAT_BITS = 0b00;

class BitBuffer {
  readonly bits: number[] = [];

  append(value: number, length: number): void {
    for (let i = length - 1; i >= 0; i -= 1) {
      this.bits.push((value >>> i) & 1);
    }
  }
}

// Builds the data codewords: mode, count, payload, terminator, byte alignment and pad bytes.
export function encodeDataCodewords(payload: Uint8Array, version: number): number[] {
  const capacityBits = totalDataCodewords(version) * 8;
  const buffer = new BitBuffer();
  buffer.append(BYTE_MODE_INDICATOR, 4);
  buffer.append(payload.length, byteCountIndicatorBits(version));
  payload.forEach((byte) => buffer.append(byte, 8));
  buffer.append(0, Math.min(4, capacityBits - buffer.bits.length));
  buffer.append(0, (8 - (buffer.bits.length % 8)) % 8);
  const codewords: number[] = [];
  for (let i = 0; i < buffer.bits.length; i += 8) {
    codewords.push(buffer.bits.slice(i, i + 8).reduce((acc, bit) => (acc << 1) | bit, 0));
  }
  for (let i = 0; codewords.length < capacityBits / 8; i += 1) {
    codewords.push(PAD_BYTES[i % 2]);
  }
  return codewords;
}

// Splits data into blocks, appends Reed-Solomon codewords and interleaves them column by column.
export function interleaveWithErrorCorrection(data: readonly number[], version: number): number[] {
  const layout = blockLayout(version);
  const dataBlocks: number[][] = [];
  let offset = 0;
  for (const group of layout.groups) {
    for (let b = 0; b < group.blocks; b += 1) {
      dataBlocks.push(data.slice(offset, offset + group.dataCodewords));
      offset += group.dataCodewords;
    }
  }
  const ecBlocks = dataBlocks.map((block) =>
    reedSolomonRemainder(block, layout.ecCodewordsPerBlock),
  );
  const result: number[] = [];
  const longest = Math.max(...dataBlocks.map((block) => block.length));
  for (let i = 0; i < longest; i += 1) {
    for (const block of dataBlocks) {
      if (i < block.length) {
        result.push(block[i]);
      }
    }
  }
  for (let i = 0; i < layout.ecCodewordsPerBlock; i += 1) {
    for (const block of ecBlocks) {
      result.push(block[i]);
    }
  }
  return result;
}

// 15 bit format information: level and mask, BCH(15,5) remainder, then the fixed XOR mask.
export function formatInformationBits(mask: number): number {
  const data = (LEVEL_M_FORMAT_BITS << 3) | mask;
  let remainder = data;
  for (let i = 0; i < 10; i += 1) {
    remainder = (remainder << 1) ^ ((remainder >>> 9) * 0x537);
  }
  return ((data << 10) | remainder) ^ 0x5412;
}

// 18 bit version information used from version 7: version number and BCH(18,6) remainder.
export function versionInformationBits(version: number): number {
  let remainder = version;
  for (let i = 0; i < 12; i += 1) {
    remainder = (remainder << 1) ^ ((remainder >>> 11) * 0x1f25);
  }
  return (version << 12) | remainder;
}
