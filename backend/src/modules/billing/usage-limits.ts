import { SubscriptionStatus, UsageMeter } from '@prisma/client';
import { isUnlimited, PlanLimits } from './plans.catalog';

export const USAGE_THRESHOLDS = [80, 100] as const;
export type UsageThreshold = (typeof USAGE_THRESHOLDS)[number];

// Only volume meters with a monthly allowance are enforced. Token and import meters are informational.
export const MONTHLY_METER_LIMITS: Partial<Record<UsageMeter, keyof PlanLimits>> = {
  [UsageMeter.MESSAGES_SENT]: 'messagesPerMonth',
  [UsageMeter.AI_RUNS]: 'aiRunsPerMonth',
  [UsageMeter.API_REQUESTS]: 'apiRequestsPerMonth',
};

export function meterLimit(limits: PlanLimits, meter: UsageMeter): number | null {
  const key = MONTHLY_METER_LIMITS[meter];
  if (!key) {
    return null;
  }
  const limit = limits[key];
  return isUnlimited(limit) ? null : limit;
}

export function usagePercentage(total: number, limit: number | null): number | null {
  if (limit === null) {
    return null;
  }
  if (limit <= 0) {
    return total > 0 ? 100 : 0;
  }
  return Math.round((total / limit) * 10000) / 100;
}

export function exceedsLimit(total: number, additional: number, limit: number | null): boolean {
  if (limit === null) {
    return false;
  }
  return total + additional > limit;
}

// Returns the thresholds crossed by moving from previousTotal to newTotal, lowest first.
export function thresholdsCrossed(
  previousTotal: number,
  newTotal: number,
  limit: number | null,
): UsageThreshold[] {
  if (limit === null || limit <= 0 || newTotal <= previousTotal) {
    return [];
  }
  return USAGE_THRESHOLDS.filter((pct) => {
    const boundary = (limit * pct) / 100;
    return previousTotal < boundary && newTotal >= boundary;
  });
}

export interface SubscriptionGate {
  status: SubscriptionStatus;
  trialEndsAt: Date | string | null;
}

export type SubscriptionGateResult = { ok: true } | { ok: false; reason: string };

// PAST_DUE keeps working during the dunning window; the cron expires it later if payment never arrives.
export function evaluateSubscriptionGate(
  gate: SubscriptionGate,
  now = new Date(),
): SubscriptionGateResult {
  if (gate.status === SubscriptionStatus.CANCELLED || gate.status === SubscriptionStatus.EXPIRED) {
    return { ok: false, reason: `subscription is ${gate.status.toLowerCase()}` };
  }
  if (gate.status === SubscriptionStatus.TRIALING && gate.trialEndsAt) {
    const trialEnd = new Date(gate.trialEndsAt);
    if (trialEnd.getTime() <= now.getTime()) {
      return { ok: false, reason: 'trial has ended' };
    }
  }
  return { ok: true };
}
