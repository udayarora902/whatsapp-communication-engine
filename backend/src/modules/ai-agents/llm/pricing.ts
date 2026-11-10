// Prices are USD per million tokens. Cost in micros of a USD equals tokens multiplied by the
// per million price, which keeps the arithmetic integer friendly.
//
// Anthropic prices are the first party list prices. OpenAI and Gemini entries reflect the last
// list prices we could verify and are flagged estimated, because those providers change prices
// and tiers (Gemini Pro charges more above 200k prompt tokens) without a version bump. Runs priced
// from an estimated entry carry "pricing_estimated" in their outcome.
export interface ModelPricing {
  inputPerMillion: number;
  outputPerMillion: number;
  estimated?: boolean;
}

export const MODEL_PRICING: Record<string, ModelPricing> = {
  'claude-fable-5-1': { inputPerMillion: 10, outputPerMillion: 50 },
  'claude-fable-5': { inputPerMillion: 10, outputPerMillion: 50 },
  'claude-opus-5-5': { inputPerMillion: 4, outputPerMillion: 20 },
  'claude-opus-5': { inputPerMillion: 5, outputPerMillion: 25 },
  'claude-opus-4-8': { inputPerMillion: 5, outputPerMillion: 25 },
  'claude-opus-4-7': { inputPerMillion: 5, outputPerMillion: 25 },
  'claude-opus-4-6': { inputPerMillion: 5, outputPerMillion: 25 },
  'claude-sonnet-5-5': { inputPerMillion: 2, outputPerMillion: 10 },
  'claude-sonnet-5': { inputPerMillion: 2, outputPerMillion: 10 },
  'claude-sonnet-4-6': { inputPerMillion: 3, outputPerMillion: 15 },
  'claude-haiku-4-5': { inputPerMillion: 1, outputPerMillion: 5 },
  'claude-haiku-4-5-20251001': { inputPerMillion: 1, outputPerMillion: 5 },
  'gpt-4o': { inputPerMillion: 2.5, outputPerMillion: 10, estimated: true },
  'gpt-4o-mini': { inputPerMillion: 0.15, outputPerMillion: 0.6, estimated: true },
  'gpt-4.1': { inputPerMillion: 2, outputPerMillion: 8, estimated: true },
  'gpt-4.1-mini': { inputPerMillion: 0.4, outputPerMillion: 1.6, estimated: true },
  'gemini-2.5-pro': { inputPerMillion: 1.25, outputPerMillion: 10, estimated: true },
  'gemini-2.5-flash': { inputPerMillion: 0.3, outputPerMillion: 2.5, estimated: true },
  'text-embedding-3-small': { inputPerMillion: 0.02, outputPerMillion: 0, estimated: true },
  'text-embedding-3-large': { inputPerMillion: 0.13, outputPerMillion: 0, estimated: true },
  'gemini-embedding-001': { inputPerMillion: 0.15, outputPerMillion: 0, estimated: true },
  'mock-v1': { inputPerMillion: 0, outputPerMillion: 0 },
};

export interface CostEstimate {
  costMicros: bigint;
  known: boolean;
  estimated: boolean;
}

export function pricingFor(model: string): { known: boolean; estimated: boolean } {
  const pricing = MODEL_PRICING[model];
  return { known: Boolean(pricing), estimated: pricing?.estimated === true };
}

export function estimateCostMicros(
  model: string,
  inputTokens: number,
  outputTokens: number,
): CostEstimate {
  const pricing = MODEL_PRICING[model];
  if (!pricing) {
    return { costMicros: BigInt(0), known: false, estimated: false };
  }
  const micros = Math.round(
    inputTokens * pricing.inputPerMillion + outputTokens * pricing.outputPerMillion,
  );
  return { costMicros: BigInt(micros), known: true, estimated: pricing.estimated === true };
}
