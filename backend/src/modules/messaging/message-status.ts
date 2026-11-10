import { MessageStatus } from '@prisma/client';

const RANK: Record<MessageStatus, number> = {
  QUEUED: 0,
  SENDING: 1,
  ACCEPTED: 2,
  SENT: 3,
  DELIVERED: 4,
  READ: 5,
  FAILED: 6,
  RECEIVED: 0,
};

const TERMINAL: ReadonlySet<MessageStatus> = new Set<MessageStatus>([
  MessageStatus.FAILED,
  MessageStatus.READ,
]);

// Provider callbacks arrive out of order and are retried. The status column only ever moves
// forward: a late "sent" after "delivered" is ignored, and nothing moves past a terminal state.
// A failure is accepted from any non terminal state except DELIVERED, since a delivered message
// cannot fail afterwards.
export function nextMessageStatus(
  current: MessageStatus,
  incoming: MessageStatus,
): MessageStatus | null {
  if (current === incoming) {
    return null;
  }
  if (TERMINAL.has(current)) {
    return null;
  }
  if (incoming === MessageStatus.FAILED) {
    return current === MessageStatus.DELIVERED ? null : MessageStatus.FAILED;
  }
  if (incoming === MessageStatus.RECEIVED || current === MessageStatus.RECEIVED) {
    return null;
  }
  return RANK[incoming] > RANK[current] ? incoming : null;
}

export function isTerminalStatus(status: MessageStatus): boolean {
  return TERMINAL.has(status);
}

export interface StatusTimestamps {
  sentAt?: Date;
  deliveredAt?: Date;
  readAt?: Date;
  failedAt?: Date;
}

// Timestamps are filled for every stage the message passed through, so a "read" that arrives
// without a prior "delivered" still records deliveredAt.
export function timestampsFor(status: MessageStatus, occurredAt: Date): StatusTimestamps {
  switch (status) {
    case MessageStatus.SENT:
      return { sentAt: occurredAt };
    case MessageStatus.DELIVERED:
      return { deliveredAt: occurredAt };
    case MessageStatus.READ:
      return { deliveredAt: occurredAt, readAt: occurredAt };
    case MessageStatus.FAILED:
      return { failedAt: occurredAt };
    default:
      return {};
  }
}
