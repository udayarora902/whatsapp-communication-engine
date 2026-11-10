import { cosineSimilarity, rankByCosine, vectorNorm } from './cosine';

describe('cosine similarity', () => {
  it('is one for identical vectors and zero for orthogonal vectors', () => {
    expect(cosineSimilarity([1, 2, 3], [1, 2, 3])).toBeCloseTo(1, 9);
    expect(cosineSimilarity([1, 0], [0, 1])).toBe(0);
  });

  it('is minus one for opposite vectors and scale invariant', () => {
    expect(cosineSimilarity([1, 1], [-1, -1])).toBeCloseTo(-1, 9);
    expect(cosineSimilarity([1, 2], [10, 20])).toBeCloseTo(1, 9);
  });

  it('returns zero for mismatched lengths or zero vectors', () => {
    expect(cosineSimilarity([1, 2], [1, 2, 3])).toBe(0);
    expect(cosineSimilarity([0, 0], [1, 2])).toBe(0);
    expect(cosineSimilarity([], [])).toBe(0);
  });

  it('computes the norm', () => {
    expect(vectorNorm([3, 4])).toBe(5);
  });

  it('ranks items by descending score and truncates to topK', () => {
    const items = [
      { id: 'a', embedding: [1, 0] },
      { id: 'b', embedding: [0.9, 0.1] },
      { id: 'c', embedding: [0, 1] },
    ];
    const ranked = rankByCosine([1, 0], items, 2);
    expect(ranked.map((r) => r.item.id)).toEqual(['a', 'b']);
    expect(ranked[0].score).toBeGreaterThan(ranked[1].score);
  });
});
