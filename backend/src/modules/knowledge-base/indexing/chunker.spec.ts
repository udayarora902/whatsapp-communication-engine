import { chunkText, estimateTokens, splitIntoSentences } from './chunker';

describe('chunker', () => {
  it('estimates four characters per token', () => {
    expect(estimateTokens('abcdefgh')).toBe(2);
    expect(estimateTokens('abc')).toBe(1);
  });

  it('splits paragraphs into sentences', () => {
    expect(splitIntoSentences('Hello there. How are you? Fine!')).toEqual([
      'Hello there.',
      'How are you?',
      'Fine!',
    ]);
  });

  it('returns a single chunk for short text and none for empty text', () => {
    expect(chunkText('')).toEqual([]);
    const chunks = chunkText('Our store opens at nine. We close at six.');
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toMatchObject({
      index: 0,
      content: 'Our store opens at nine. We close at six.',
    });
  });

  it('splits long text into roughly target sized chunks with sentence overlap', () => {
    const sentence = 'Sentence number N talks about shipping and returns in detail. ';
    const text = Array.from({ length: 80 }, (_, i) => sentence.replace('N', String(i))).join('');
    const chunks = chunkText(text, { targetTokens: 100, overlapTokens: 20 });
    expect(chunks.length).toBeGreaterThan(5);
    for (const chunk of chunks) {
      expect(chunk.tokenCount).toBeLessThanOrEqual(110);
    }
    expect(chunks.map((c) => c.index)).toEqual(chunks.map((_, i) => i));
    const firstTail = chunks[0].content.split('. ').slice(-2)[0];
    expect(chunks[1].content).toContain(firstTail);
  });

  it('never cuts a sentence unless it exceeds the chunk size on its own', () => {
    const long = 'word '.repeat(600).trim();
    const chunks = chunkText(long, { targetTokens: 50, overlapTokens: 0 });
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.content.length).toBeLessThanOrEqual(200);
    }
  });

  it('keeps paragraph boundaries as unit boundaries', () => {
    const chunks = chunkText('First paragraph here.\n\nSecond paragraph here.', {
      targetTokens: 6,
      overlapTokens: 0,
    });
    expect(chunks.map((c) => c.content)).toEqual([
      'First paragraph here.',
      'Second paragraph here.',
    ]);
  });
});
