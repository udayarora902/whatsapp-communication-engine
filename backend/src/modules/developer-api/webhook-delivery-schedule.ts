const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

// Delay applied after the n-th failed attempt before attempt n+1. The first attempt runs as soon as
// the event is dispatched, so a delivery that fails every time spans roughly 43 hours.
export const RETRY_SCHEDULE_MS: readonly number[] = [
  1 * MINUTE,
  5 * MINUTE,
  30 * MINUTE,
  2 * HOUR,
  6 * HOUR,
  12 * HOUR,
  24 * HOUR,
  24 * HOUR,
];

export const MAX_DELIVERY_ATTEMPTS = 8;

// Consecutive failed deliveries (across events) after which a subscription is disabled.
export const DISABLE_AFTER_FAILURES = 20;

export const RESPONSE_BODY_LIMIT = 4096;

// Returns the delay before the next attempt given how many attempts have already been made, or
// null when the delivery has used up its budget.
export function nextAttemptDelayMs(attemptsMade: number): number | null {
  if (attemptsMade < 1 || attemptsMade >= MAX_DELIVERY_ATTEMPTS) {
    return null;
  }
  return RETRY_SCHEDULE_MS[Math.min(attemptsMade - 1, RETRY_SCHEDULE_MS.length - 1)];
}

export function truncateBody(body: string | undefined): string | null {
  if (!body) {
    return null;
  }
  return body.length > RESPONSE_BODY_LIMIT ? body.slice(0, RESPONSE_BODY_LIMIT) : body;
}
