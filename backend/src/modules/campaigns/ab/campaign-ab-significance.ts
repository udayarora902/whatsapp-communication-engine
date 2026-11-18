export interface ProportionSample {
  successes: number;
  trials: number;
}

export interface ZTestResult {
  zScore: number;
  pValue: number;
}

// Abramowitz and Stegun formula 7.1.26, accurate to about 1.5e-7, which is plenty for a hint.
function erf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const poly =
    t *
    (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  return sign * (1 - poly * Math.exp(-ax * ax));
}

export function normalCdf(z: number): number {
  return 0.5 * (1 + erf(z / Math.SQRT2));
}

// Two sided two proportion z test with a pooled standard error. Degenerate inputs (no trials, or
// both rates at 0 or 1) carry no evidence, so they return a p value of 1.
export function twoProportionZTest(a: ProportionSample, b: ProportionSample): ZTestResult {
  if (a.trials <= 0 || b.trials <= 0) {
    return { zScore: 0, pValue: 1 };
  }
  const p1 = a.successes / a.trials;
  const p2 = b.successes / b.trials;
  const pooled = (a.successes + b.successes) / (a.trials + b.trials);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / a.trials + 1 / b.trials));
  if (se === 0 || !Number.isFinite(se)) {
    return { zScore: 0, pValue: 1 };
  }
  const zScore = (p1 - p2) / se;
  const pValue = Math.min(1, Math.max(0, 2 * (1 - normalCdf(Math.abs(zScore)))));
  return { zScore: round(zScore, 4), pValue: round(pValue, 6) };
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
