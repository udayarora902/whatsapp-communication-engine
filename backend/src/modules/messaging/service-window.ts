export const SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;

// Timestamps slightly in the future only mean clock skew between nodes and the provider, so the
// window stays open for them. Anything further ahead is treated as corrupt data and closed.
export const CLOCK_SKEW_TOLERANCE_MS = 5 * 60 * 1000;

export interface ServiceWindowSource {
  lastInboundAt: Date | string | null | undefined;
}

function inboundTime(conversation: ServiceWindowSource): number | null {
  if (!conversation.lastInboundAt) {
    return null;
  }
  const ts = new Date(conversation.lastInboundAt).getTime();
  return Number.isFinite(ts) ? ts : null;
}

// WhatsApp only allows free form business messages within 24 hours of the customer's last
// message. Everything else must be an approved template. Shared by messaging and the inbox.
export function isWithinServiceWindow(
  conversation: ServiceWindowSource,
  now: Date = new Date(),
): boolean {
  const last = inboundTime(conversation);
  if (last === null) {
    return false;
  }
  const elapsed = now.getTime() - last;
  return elapsed >= -CLOCK_SKEW_TOLERANCE_MS && elapsed < SERVICE_WINDOW_MS;
}

export function serviceWindowClosesAt(conversation: ServiceWindowSource): Date | null {
  const last = inboundTime(conversation);
  return last === null ? null : new Date(last + SERVICE_WINDOW_MS);
}
