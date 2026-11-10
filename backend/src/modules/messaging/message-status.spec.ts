import { MessageStatus } from '@prisma/client';
import { isTerminalStatus, nextMessageStatus, timestampsFor } from './message-status';

describe('nextMessageStatus', () => {
  it('moves forward through the delivery pipeline', () => {
    expect(nextMessageStatus(MessageStatus.QUEUED, MessageStatus.SENDING)).toBe(
      MessageStatus.SENDING,
    );
    expect(nextMessageStatus(MessageStatus.SENDING, MessageStatus.ACCEPTED)).toBe(
      MessageStatus.ACCEPTED,
    );
    expect(nextMessageStatus(MessageStatus.ACCEPTED, MessageStatus.SENT)).toBe(MessageStatus.SENT);
    expect(nextMessageStatus(MessageStatus.SENT, MessageStatus.DELIVERED)).toBe(
      MessageStatus.DELIVERED,
    );
    expect(nextMessageStatus(MessageStatus.DELIVERED, MessageStatus.READ)).toBe(MessageStatus.READ);
  });

  it('skips stages when callbacks arrive out of order', () => {
    expect(nextMessageStatus(MessageStatus.ACCEPTED, MessageStatus.READ)).toBe(MessageStatus.READ);
    expect(nextMessageStatus(MessageStatus.ACCEPTED, MessageStatus.DELIVERED)).toBe(
      MessageStatus.DELIVERED,
    );
  });

  it('never downgrades', () => {
    expect(nextMessageStatus(MessageStatus.DELIVERED, MessageStatus.SENT)).toBeNull();
    expect(nextMessageStatus(MessageStatus.READ, MessageStatus.DELIVERED)).toBeNull();
    expect(nextMessageStatus(MessageStatus.SENT, MessageStatus.ACCEPTED)).toBeNull();
    expect(nextMessageStatus(MessageStatus.SENT, MessageStatus.SENT)).toBeNull();
  });

  it('treats FAILED as terminal and refuses failure after delivery', () => {
    expect(nextMessageStatus(MessageStatus.SENT, MessageStatus.FAILED)).toBe(MessageStatus.FAILED);
    expect(nextMessageStatus(MessageStatus.QUEUED, MessageStatus.FAILED)).toBe(
      MessageStatus.FAILED,
    );
    expect(nextMessageStatus(MessageStatus.FAILED, MessageStatus.DELIVERED)).toBeNull();
    expect(nextMessageStatus(MessageStatus.FAILED, MessageStatus.SENT)).toBeNull();
    expect(nextMessageStatus(MessageStatus.DELIVERED, MessageStatus.FAILED)).toBeNull();
    expect(nextMessageStatus(MessageStatus.READ, MessageStatus.FAILED)).toBeNull();
  });

  it('keeps inbound messages out of the outbound pipeline', () => {
    expect(nextMessageStatus(MessageStatus.RECEIVED, MessageStatus.DELIVERED)).toBeNull();
    expect(nextMessageStatus(MessageStatus.SENT, MessageStatus.RECEIVED)).toBeNull();
  });

  it('reports terminal states', () => {
    expect(isTerminalStatus(MessageStatus.FAILED)).toBe(true);
    expect(isTerminalStatus(MessageStatus.READ)).toBe(true);
    expect(isTerminalStatus(MessageStatus.DELIVERED)).toBe(false);
  });
});

describe('timestampsFor', () => {
  const at = new Date('2026-01-01T00:00:00Z');

  it('fills delivery and read timestamps together on read', () => {
    expect(timestampsFor(MessageStatus.READ, at)).toEqual({ deliveredAt: at, readAt: at });
    expect(timestampsFor(MessageStatus.DELIVERED, at)).toEqual({ deliveredAt: at });
    expect(timestampsFor(MessageStatus.SENT, at)).toEqual({ sentAt: at });
    expect(timestampsFor(MessageStatus.FAILED, at)).toEqual({ failedAt: at });
    expect(timestampsFor(MessageStatus.ACCEPTED, at)).toEqual({});
  });
});
