import { CampaignStatus } from '@prisma/client';
import { InvalidStateDomainError } from '../../common/errors/domain.errors';

// Single source of truth for campaign lifecycle transitions. Services and processors must go
// through assertTransition so that no code path moves a campaign into an unexpected state.
export const CAMPAIGN_TRANSITIONS: Readonly<Record<CampaignStatus, readonly CampaignStatus[]>> = {
  DRAFT: ['PENDING_APPROVAL', 'SCHEDULED', 'QUEUING', 'CANCELLED'],
  PENDING_APPROVAL: ['DRAFT', 'SCHEDULED', 'CANCELLED'],
  SCHEDULED: ['QUEUING', 'DRAFT', 'CANCELLED'],
  QUEUING: ['RUNNING', 'PAUSED', 'COMPLETED', 'CANCELLED', 'FAILED'],
  RUNNING: ['PAUSED', 'COMPLETED', 'CANCELLED', 'FAILED'],
  PAUSED: ['RUNNING', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
  FAILED: [],
};

export const EDITABLE_STATUSES: readonly CampaignStatus[] = [
  'DRAFT',
  'PENDING_APPROVAL',
  'SCHEDULED',
];
export const DELETABLE_STATUSES: readonly CampaignStatus[] = ['DRAFT'];
export const STARTABLE_STATUSES: readonly CampaignStatus[] = ['DRAFT', 'SCHEDULED'];
export const TERMINAL_STATUSES: readonly CampaignStatus[] = ['COMPLETED', 'CANCELLED', 'FAILED'];
export const ACTIVE_STATUSES: readonly CampaignStatus[] = ['QUEUING', 'RUNNING', 'PAUSED'];

export function canTransition(from: CampaignStatus, to: CampaignStatus): boolean {
  return CAMPAIGN_TRANSITIONS[from].includes(to);
}

export function assertTransition(from: CampaignStatus, to: CampaignStatus): void {
  if (!canTransition(from, to)) {
    throw new InvalidStateDomainError(`Campaign cannot move from ${from} to ${to}`, { from, to });
  }
}

export function isTerminal(status: CampaignStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

export function isEditable(status: CampaignStatus): boolean {
  return EDITABLE_STATUSES.includes(status);
}

export function assertEditable(status: CampaignStatus): void {
  if (!isEditable(status)) {
    throw new InvalidStateDomainError(`Campaign in status ${status} cannot be edited`, { status });
  }
}

export function assertDeletable(status: CampaignStatus): void {
  if (!DELETABLE_STATUSES.includes(status)) {
    throw new InvalidStateDomainError(`Only draft campaigns can be deleted`, { status });
  }
}

// The timestamp column that records when a campaign entered the given status, if any.
export function timestampFieldFor(
  status: CampaignStatus,
): 'startedAt' | 'pausedAt' | 'completedAt' | 'cancelledAt' | null {
  switch (status) {
    case 'RUNNING':
      return 'startedAt';
    case 'PAUSED':
      return 'pausedAt';
    case 'COMPLETED':
      return 'completedAt';
    case 'CANCELLED':
      return 'cancelledAt';
    default:
      return null;
  }
}
