import {
  VariantCounts,
  computeVariantMetrics,
  rankVariants,
  selectWinner,
} from './campaign-ab-winner';

function variant(
  key: string,
  delivered: number,
  extra: Partial<VariantCounts> = {},
): VariantCounts {
  return {
    key,
    assigned: delivered,
    sent: delivered,
    delivered,
    read: 0,
    clicked: 0,
    replied: 0,
    converted: 0,
    revenueMinor: 0,
    ...extra,
  };
}

describe('A/B winner selection', () => {
  it('computes rates against deliveries', () => {
    const metrics = computeVariantMetrics(
      variant('A', 40, { read: 30, clicked: 10, replied: 4, converted: 2 }),
    );
    expect(metrics).toMatchObject({
      readRate: 0.75,
      clickRate: 0.25,
      replyRate: 0.1,
      conversionRate: 0.05,
    });
    expect(computeVariantMetrics(variant('B', 0)).readRate).toBe(0);
  });

  it('picks the best variant on the winner metric', () => {
    const decision = selectWinner(
      [variant('A', 50, { clicked: 5 }), variant('B', 50, { clicked: 15 })],
      'click_rate',
    );
    expect(decision).toEqual({
      winnerKey: 'B',
      metric: 'click_rate',
      lowSample: false,
      eligibleKeys: ['A', 'B'],
    });
  });

  it('ignores variants below the minimum sample while another one qualifies', () => {
    const decision = selectWinner(
      [variant('A', 29, { clicked: 29 }), variant('B', 30, { clicked: 3 })],
      'click_rate',
    );
    expect(decision?.winnerKey).toBe('B');
    expect(decision?.eligibleKeys).toEqual(['B']);
  });

  it('falls back to all variants and flags low samples when none qualifies', () => {
    const decision = selectWinner(
      [variant('A', 10, { replied: 1 }), variant('B', 12, { replied: 6 })],
      'reply_rate',
    );
    expect(decision).toMatchObject({ winnerKey: 'B', lowSample: true, eligibleKeys: [] });
  });

  it('breaks ties on read rate and then on the variant key', () => {
    const byRead = selectWinner(
      [variant('A', 40, { clicked: 4, read: 10 }), variant('B', 40, { clicked: 4, read: 20 })],
      'click_rate',
    );
    expect(byRead?.winnerKey).toBe('B');
    const byKey = selectWinner(
      [variant('C', 40, { clicked: 4, read: 10 }), variant('A', 40, { clicked: 4, read: 10 })],
      'click_rate',
    );
    expect(byKey?.winnerKey).toBe('A');
    expect(
      rankVariants([variant('B', 30), variant('A', 30)], 'read_rate').map((v) => v.key),
    ).toEqual(['A', 'B']);
  });

  it('returns null without variants', () => {
    expect(selectWinner([], 'read_rate')).toBeNull();
  });
});
