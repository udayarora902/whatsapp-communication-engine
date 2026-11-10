import { createHash } from 'node:crypto';

export const DEFAULT_DEDUPE_WINDOW_MINUTES = 1;

// Payload fields that identify the triggering entity, checked in priority order.
const UNIQUE_FIELDS = [
  'messageId',
  'orderId',
  'paymentId',
  'cartId',
  'conversationId',
  'contactId',
  'id',
];

export function eventUniquePart(payload: Record<string, unknown>): string {
  for (const field of UNIQUE_FIELDS) {
    const value = payload[field];
    if (typeof value === 'string' && value.length > 0) {
      return `${field}=${value}`;
    }
    if (typeof value === 'number') {
      return `${field}=${value}`;
    }
  }
  return `hash=${createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0, 32)}`;
}

export function dedupeBucket(occurredAt: Date, windowMinutes: number): string {
  const minutes = Math.max(1, Math.floor(windowMinutes));
  return String(Math.floor(occurredAt.getTime() / (minutes * 60000)));
}

// The key is unique per workflow, so repeated deliveries of the same event inside the dedupe
// window collide on the (workflowId, dedupeKey) constraint and are skipped.
export function computeDedupeKey(input: {
  workflowId: string;
  eventName: string;
  payload: Record<string, unknown>;
  occurredAt: Date;
  windowMinutes?: number;
}): string {
  const window = input.windowMinutes ?? DEFAULT_DEDUPE_WINDOW_MINUTES;
  return [
    input.workflowId,
    input.eventName,
    eventUniquePart(input.payload),
    dedupeBucket(input.occurredAt, window),
  ].join(':');
}

export function scheduledDedupeKey(
  workflowId: string,
  contactId: string,
  minuteKey: string,
): string {
  return `${workflowId}:scheduled:${contactId}:${minuteKey}`;
}
