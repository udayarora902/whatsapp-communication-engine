import { computeVariantMetrics } from './campaign-ab-winner';
import { normalCdf, twoProportionZTest } from './campaign-ab-significance';
import { significanceHint } from './campaign-ab-report.service';

describe('two proportion z test', () => {
  it('approximates the normal distribution', () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 6);
    expect(normalCdf(1.96)).toBeCloseTo(0.975, 3);
    expect(normalCdf(-1.96)).toBeCloseTo(0.025, 3);
  });

  it('matches a textbook example', () => {
    // 45/100 versus 30/100: pooled p 0.375, z about 2.19, two sided p about 0.0285.
    const result = twoProportionZTest(
      { successes: 45, trials: 100 },
      { successes: 30, trials: 100 },
    );
    expect(result.zScore).toBeCloseTo(2.1909, 3);
    expect(result.pValue).toBeCloseTo(0.0285, 3);
  });

  it('is symmetric and returns 1 for identical or degenerate samples', () => {
    const ab = twoProportionZTest({ successes: 10, trials: 50 }, { successes: 20, trials: 50 });
    const ba = twoProportionZTest({ successes: 20, trials: 50 }, { successes: 10, trials: 50 });
    expect(ab.pValue).toBe(ba.pValue);
    expect(ab.zScore).toBe(-ba.zScore);
    expect(
      twoProportionZTest({ successes: 5, trials: 50 }, { successes: 5, trials: 50 }).pValue,
    ).toBe(1);
    expect(
      twoProportionZTest({ successes: 0, trials: 0 }, { successes: 3, trials: 10 }).pValue,
    ).toBe(1);
    expect(
      twoProportionZTest({ successes: 10, trials: 10 }, { successes: 10, trials: 10 }).pValue,
    ).toBe(1);
  });

  it('builds a significance hint for the two leading variants', () => {
    const base = {
      sent: 100,
      assigned: 100,
      delivered: 100,
      read: 0,
      replied: 0,
      converted: 0,
      revenueMinor: 0,
    };
    const hint = significanceHint(
      [
        computeVariantMetrics({ ...base, key: 'A', clicked: 30 }),
        computeVariantMetrics({ ...base, key: 'B', clicked: 45 }),
        computeVariantMetrics({ ...base, key: 'C', clicked: 5 }),
      ],
      'click_rate',
    );
    expect(hint).toMatchObject({ leader: 'B', runnerUp: 'A', significant: true });
    expect(significanceHint([], 'click_rate')).toBeNull();
  });
});
