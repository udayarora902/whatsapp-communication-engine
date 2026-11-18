import { PendingWait } from './execution-engine.service';

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function idOf(value: unknown): string | null {
  if (typeof value === 'string' && value.length > 0) return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

// Decides whether an event for the waiting contact should resume a parked execution. Events are
// already filtered by organization, contact and event name; this adds the finer rules: the reply
// id must be one the node listens for, a reply quoting another message belongs to another flow,
// and an execution started for one order only resumes on events for that same order.
export function waitAcceptsEvent(
  pending: PendingWait,
  triggerPayload: Record<string, unknown>,
  eventPayload: Record<string, unknown>,
): boolean {
  if (pending.replyIds) {
    const replyId = idOf(record(eventPayload.reply).id);
    if (!replyId || !pending.replyIds.includes(replyId)) {
      return false;
    }
  }
  if (pending.contextMessageId) {
    const quoted = idOf(eventPayload.contextMessageId);
    if (quoted && quoted !== pending.contextMessageId) {
      return false;
    }
  }
  const executionOrder = idOf(triggerPayload.orderId);
  const eventOrder = idOf(eventPayload.orderId);
  return !(executionOrder && eventOrder && executionOrder !== eventOrder);
}
