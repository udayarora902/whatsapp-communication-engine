import { encodeDataCodewords, interleaveWithErrorCorrection } from './qr-bits';
import { MASKS, QrMatrix } from './qr-matrix';
import { maskPenalty } from './qr-penalty';
import { selectVersion } from './qr-tables';

export interface QrCode {
  version: number;
  size: number;
  mask: number;
  modules: boolean[][];
}

export interface QrEncodeOptions {
  // Forces a mask, used by tests that compare against known format information.
  mask?: number;
}

// Encodes text as UTF-8 in byte mode at error correction level M, versions 1 to 10.
export function encodeQr(text: string, options: QrEncodeOptions = {}): QrCode {
  const payload = new TextEncoder().encode(text);
  const version = selectVersion(payload.length);
  const codewords = interleaveWithErrorCorrection(encodeDataCodewords(payload, version), version);
  const base = new QrMatrix(version);
  base.drawFunctionPatterns();
  base.drawCodewords(codewords);
  const candidates = options.mask === undefined ? MASKS.map((_, i) => i) : [options.mask];
  let best: { matrix: QrMatrix; mask: number; score: number } | null = null;
  for (const mask of candidates) {
    const matrix = base.clone();
    matrix.applyMask(mask);
    matrix.drawFormatBits(mask);
    const score = maskPenalty(matrix.modules);
    if (!best || score < best.score) {
      best = { matrix, mask, score };
    }
  }
  const chosen = best as { matrix: QrMatrix; mask: number };
  return {
    version,
    size: chosen.matrix.size,
    mask: chosen.mask,
    modules: chosen.matrix.modules,
  };
}
