import { BillingInterval } from '@prisma/client';
import { periodKey } from '../../common/utils/slug';

const PERIOD_KEY_PATTERN = /^(\d{4})-(0[1-9]|1[0-2])$/;

export interface PeriodRange {
  key: string;
  start: Date;
  end: Date;
}

export function isValidPeriodKey(key: string): boolean {
  return PERIOD_KEY_PATTERN.test(key);
}

// Period keys are UTC calendar months so ledger totals never depend on the tenant timezone.
export function parsePeriodKey(key: string): PeriodRange {
  const match = PERIOD_KEY_PATTERN.exec(key);
  if (!match) {
    throw new Error(`Invalid period key: ${key}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  return {
    key,
    start: new Date(Date.UTC(year, month - 1, 1)),
    end: new Date(Date.UTC(year, month, 1)),
  };
}

export function currentPeriodKey(now = new Date()): string {
  return periodKey(now);
}

export function recentPeriodKeys(months: number, now = new Date()): string[] {
  const keys: string[] = [];
  for (let i = 0; i < months; i += 1) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    keys.push(periodKey(d));
  }
  return keys;
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000);
}

// Adds one billing interval while clamping the day of month so Jan 31 plus a month is Feb 28/29.
export function addInterval(date: Date, interval: BillingInterval): Date {
  const months = interval === BillingInterval.ANNUAL ? 12 : 1;
  const target = new Date(date.getTime());
  const day = target.getUTCDate();
  target.setUTCDate(1);
  target.setUTCMonth(target.getUTCMonth() + months);
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target;
}

export function secondsUntil(date: Date, now = new Date()): number {
  return Math.max(0, Math.floor((date.getTime() - now.getTime()) / 1000));
}

export const USAGE_COUNTER_TTL_SECONDS = 40 * 86_400;
