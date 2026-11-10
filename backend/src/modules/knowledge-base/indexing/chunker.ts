export interface TextChunk {
  index: number;
  content: string;
  tokenCount: number;
}

export interface ChunkOptions {
  targetTokens?: number;
  overlapTokens?: number;
}

const DEFAULT_TARGET_TOKENS = 400;
const DEFAULT_OVERLAP_TOKENS = 50;

// A rough estimator is enough for sizing chunks; exact tokenization differs per provider.
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export function splitIntoSentences(paragraph: string): string[] {
  const parts = paragraph.match(/[^.!?\n]+[.!?]*\s*/g);
  if (!parts) {
    return paragraph.trim().length > 0 ? [paragraph.trim()] : [];
  }
  return parts.map((p) => p.trim()).filter((p) => p.length > 0);
}

function splitLongSentence(sentence: string, maxChars: number): string[] {
  const pieces: string[] = [];
  let rest = sentence;
  while (rest.length > maxChars) {
    let cut = rest.lastIndexOf(' ', maxChars);
    if (cut <= 0) {
      cut = maxChars;
    }
    pieces.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest.length > 0) {
    pieces.push(rest);
  }
  return pieces;
}

function tailForOverlap(units: string[], overlapTokens: number): string[] {
  const tail: string[] = [];
  let tokens = 0;
  for (let i = units.length - 1; i >= 0 && tokens < overlapTokens; i -= 1) {
    tail.unshift(units[i]);
    tokens += estimateTokens(units[i]);
  }
  return tail;
}

// Chunks are built from sentence units so a chunk never cuts a sentence in half, and the
// overlap repeats the trailing sentences of the previous chunk to keep context across cuts.
export function chunkText(text: string, options: ChunkOptions = {}): TextChunk[] {
  const targetTokens = options.targetTokens ?? DEFAULT_TARGET_TOKENS;
  const overlapTokens = options.overlapTokens ?? DEFAULT_OVERLAP_TOKENS;
  const maxChars = targetTokens * 4;
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (normalized.length === 0) {
    return [];
  }
  const units: string[] = [];
  for (const paragraph of normalized.split(/\n\s*\n+/)) {
    for (const sentence of splitIntoSentences(paragraph)) {
      if (sentence.length > maxChars) {
        units.push(...splitLongSentence(sentence, maxChars));
      } else {
        units.push(sentence);
      }
    }
  }
  const chunks: TextChunk[] = [];
  let current: string[] = [];
  let currentTokens = 0;
  const flush = () => {
    if (current.length === 0) {
      return;
    }
    const content = current.join(' ').trim();
    chunks.push({ index: chunks.length, content, tokenCount: estimateTokens(content) });
  };
  for (const unit of units) {
    const unitTokens = estimateTokens(unit);
    if (current.length > 0 && currentTokens + unitTokens > targetTokens) {
      flush();
      current = tailForOverlap(current, overlapTokens);
      currentTokens = current.reduce((sum, u) => sum + estimateTokens(u), 0);
    }
    current.push(unit);
    currentTokens += unitTokens;
  }
  flush();
  return dedupeTrailingOverlapOnly(chunks);
}

// When the last flush contains only the overlap of the previous chunk it adds no information.
function dedupeTrailingOverlapOnly(chunks: TextChunk[]): TextChunk[] {
  if (chunks.length < 2) {
    return chunks;
  }
  const last = chunks[chunks.length - 1];
  const previous = chunks[chunks.length - 2];
  if (previous.content.endsWith(last.content)) {
    return chunks.slice(0, -1);
  }
  return chunks;
}
