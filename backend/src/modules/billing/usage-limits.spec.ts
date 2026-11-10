import { SubscriptionStatus, UsageMeter } from '@prisma/client';
import {
  DEFAULT_PLAN_LIMITS,
  PLAN_CATALOG,
  comparePlans,
  readPlanLimits,
  UNLIMITED_THRESHOLD,
} from './plans.catalog';
import {
  evaluateSubscriptionGate,
  exceedsLimit,
  meterLimit,
  thresholdsCrossed,
  usagePercentage,
} from './usage-limits';

describe('plan limits', () => {
  it('fills missing and invalid keys with defaults', () => {
    const limits = readPlanLimits({ contacts: 10, members: -1, channels: 'x' });
    expect(limits.contacts).toBe(10);
    expect(limits.members).toBe(DEFAULT_PLAN_LIMITS.members);
    expect(limits.channels).toBe(DEFAULT_PLAN_LIMITS.channels);
    expect(readPlanLimits(null)).toEqual(DEFAULT_PLAN_LIMITS);
  });

  it('maps only monthly meters to limits and treats enterprise values as unlimited', () => {
    const free = readPlanLimits(PLAN_CATALOG[0].limits as never);
    expect(meterLimit(free, UsageMeter.MESSAGES_SENT)).toBe(1000);
    expect(meterLimit(free, UsageMeter.AI_RUNS)).toBe(100);
    expect(meterLimit(free, UsageMeter.API_REQUESTS)).toBe(10000);
    expect(meterLimit(free, UsageMeter.AI_INPUT_TOKENS)).toBeNull();
    expect(
      meterLimit({ ...free, messagesPerMonth: UNLIMITED_THRESHOLD }, UsageMeter.MESSAGES_SENT),
    ).toBeNull();
  });

  it('detects exceeding a limit including the additional quantity', () => {
    expect(exceedsLimit(999, 1, 1000)).toBe(false);
    expect(exceedsLimit(1000, 1, 1000)).toBe(true);
    expect(exceedsLimit(5, 100, null)).toBe(false);
  });

  it('computes percentages', () => {
    expect(usagePercentage(250, 1000)).toBe(25);
    expect(usagePercentage(1, 3)).toBe(33.33);
    expect(usagePercentage(5, null)).toBeNull();
  });

  it('orders plans for upgrade and downgrade decisions', () => {
    expect(
      comparePlans(
        { key: 'starter', priceMonthlyMinor: 2999 },
        { key: 'growth', priceMonthlyMinor: 9999 },
      ),
    ).toBeGreaterThan(0);
    expect(
      comparePlans(
        { key: 'growth', priceMonthlyMinor: 9999 },
        { key: 'free', priceMonthlyMinor: 0 },
      ),
    ).toBeLessThan(0);
  });
});

describe('threshold detection', () => {
  it('reports 80 and 100 percent crossings once', () => {
    expect(thresholdsCrossed(700, 800, 1000)).toEqual([80]);
    expect(thresholdsCrossed(800, 900, 1000)).toEqual([]);
    expect(thresholdsCrossed(900, 1000, 1000)).toEqual([100]);
    expect(thresholdsCrossed(0, 1200, 1000)).toEqual([80, 100]);
    expect(thresholdsCrossed(0, 5000, null)).toEqual([]);
  });
});

describe('subscription gate', () => {
  const now = new Date('2026-11-15T00:00:00Z');
  it('blocks cancelled, expired and ended trials', () => {
    expect(
      evaluateSubscriptionGate({ status: SubscriptionStatus.CANCELLED, trialEndsAt: null }, now).ok,
    ).toBe(false);
    expect(
      evaluateSubscriptionGate({ status: SubscriptionStatus.EXPIRED, trialEndsAt: null }, now).ok,
    ).toBe(false);
    expect(
      evaluateSubscriptionGate(
        { status: SubscriptionStatus.TRIALING, trialEndsAt: '2026-11-01T00:00:00Z' },
        now,
      ).ok,
    ).toBe(false);
  });
  it('allows active, past due and running trials', () => {
    expect(
      evaluateSubscriptionGate({ status: SubscriptionStatus.ACTIVE, trialEndsAt: null }, now).ok,
    ).toBe(true);
    expect(
      evaluateSubscriptionGate({ status: SubscriptionStatus.PAST_DUE, trialEndsAt: null }, now).ok,
    ).toBe(true);
    expect(
      evaluateSubscriptionGate(
        { status: SubscriptionStatus.TRIALING, trialEndsAt: '2026-11-20T00:00:00Z' },
        now,
      ).ok,
    ).toBe(true);
  });
});
