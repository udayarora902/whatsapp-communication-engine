import { ConversationStatus } from '@prisma/client';
import { asRecord } from './inbox.types';

export function computeSlaDueAt(from: Date, minutes: number | null | undefined): Date | null {
  if (!minutes || !Number.isFinite(minutes) || minutes <= 0) {
    return null;
  }
  return new Date(from.getTime() + Math.round(minutes * 60 * 1000));
}

export interface SlaCandidate {
  slaDueAt: Date | null;
  firstResponseAt: Date | null;
  firstResponseBreachedAt?: Date | null;
  status: ConversationStatus;
  metadata: unknown;
}

export interface ResolutionSlaCandidate {
  resolutionDueAt: Date | null;
  resolutionBreachedAt: Date | null;
  resolvedAt: Date | null;
  status: ConversationStatus;
}

const UNRESOLVED: ConversationStatus[] = ['OPEN', 'PENDING', 'SNOOZED'];

// A breach is only counted once: the sweep flags it (column plus the legacy metadata key) so later
// runs skip it.
export function isSlaBreached(conversation: SlaCandidate, now: Date = new Date()): boolean {
  if (!conversation.slaDueAt || conversation.firstResponseAt || conversation.status !== 'OPEN') {
    return false;
  }
  if (conversation.firstResponseBreachedAt || asRecord(conversation.metadata).slaBreachedAt) {
    return false;
  }
  return conversation.slaDueAt.getTime() < now.getTime();
}

export function isResolutionBreached(
  conversation: ResolutionSlaCandidate,
  now: Date = new Date(),
): boolean {
  if (
    !conversation.resolutionDueAt ||
    conversation.resolutionBreachedAt ||
    conversation.resolvedAt
  ) {
    return false;
  }
  if (!UNRESOLVED.includes(conversation.status)) {
    return false;
  }
  return conversation.resolutionDueAt.getTime() < now.getTime();
}
