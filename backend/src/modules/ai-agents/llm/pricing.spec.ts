import { MODEL_PRICING, estimateCostMicros, pricingFor } from './pricing';

describe('estimateCostMicros', () => {
  it('prices known models per million tokens in micros', () => {
    const result = estimateCostMicros('claude-sonnet-5-5', 1_000_000, 100_000);
    expect(result).toEqual({
      costMicros: BigInt(2_000_000 + 1_000_000),
      known: true,
      estimated: false,
    });
  });

  it('uses the current Anthropic list prices', () => {
    expect(MODEL_PRICING['claude-opus-5-5']).toEqual({ inputPerMillion: 4, outputPerMillion: 20 });
    expect(MODEL_PRICING['claude-haiku-4-5']).toEqual({ inputPerMillion: 1, outputPerMillion: 5 });
    expect(MODEL_PRICING['claude-fable-5-1']).toEqual({
      inputPerMillion: 10,
      outputPerMillion: 50,
    });
  });

  it('rounds fractional micros and flags estimated entries', () => {
    const result = estimateCostMicros('gpt-4o-mini', 3, 3);
    expect(result.costMicros).toBe(BigInt(2));
    expect(result.estimated).toBe(true);
    expect(pricingFor('gemini-2.5-pro')).toEqual({ known: true, estimated: true });
  });

  it('flags unknown models and charges zero', () => {
    const result = estimateCostMicros('some-future-model', 1000, 1000);
    expect(result).toEqual({ costMicros: BigInt(0), known: false, estimated: false });
    expect(pricingFor('some-future-model')).toEqual({ known: false, estimated: false });
  });
});
