import { ValidationDomainError } from '../../common/errors/domain.errors';
import { AnalyticsRange, TimeseriesInterval } from './analytics.types';

const DAY_MS = 86_400_000;
export const DEFAULT_RANGE_DAYS = 30;
export const MAX_RANGE_DAYS = 366;
export const MAX_HOURLY_RANGE_DAYS = 14;

export function parseRange(
  input: { from?: string; to?: string; channelId?: string },
  now = new Date(),
): AnalyticsRange {
  const to = input.to ? new Date(input.to) : now;
  const from = input.from
    ? new Date(input.from)
    : new Date(to.getTime() - DEFAULT_RANGE_DAYS * DAY_MS);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    throw new ValidationDomainError('from and to must be ISO 8601 timestamps');
  }
  if (from >= to) {
    throw new ValidationDomainError('from must be earlier than to');
  }
  if (to.getTime() - from.getTime() > MAX_RANGE_DAYS * DAY_MS) {
    throw new ValidationDomainError(`The range cannot exceed ${MAX_RANGE_DAYS} days`);
  }
  return { from, to, channelId: input.channelId };
}

export function assertIntervalFits(range: AnalyticsRange, interval: TimeseriesInterval): void {
  if (
    interval === 'hour' &&
    range.to.getTime() - range.from.getTime() > MAX_HOURLY_RANGE_DAYS * DAY_MS
  ) {
    throw new ValidationDomainError(`Hourly series are limited to ${MAX_HOURLY_RANGE_DAYS} days`);
  }
}

export function rangeCacheKey(
  prefix: string,
  organizationId: string,
  range: AnalyticsRange,
): string {
  return `analytics:${prefix}:${organizationId}:${range.from.toISOString()}:${range.to.toISOString()}:${range.channelId ?? 'all'}`;
}

// The last full ISO week: Monday 00:00 UTC seven days ago up to (not including) the most recent Monday.
export function lastFullWeek(now = new Date()): AnalyticsRange {
  const day = now.getUTCDay();
  const daysSinceMonday = (day + 6) % 7;
  const thisMonday = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - daysSinceMonday),
  );
  return { from: new Date(thisMonday.getTime() - 7 * DAY_MS), to: thisMonday };
}

export function truncateToInterval(date: Date, interval: TimeseriesInterval): Date {
  if (interval === 'hour') {
    return new Date(
      Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), date.getUTCHours()),
    );
  }
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

export function stepInterval(date: Date, interval: TimeseriesInterval): Date {
  return new Date(date.getTime() + (interval === 'hour' ? 3_600_000 : DAY_MS));
}
