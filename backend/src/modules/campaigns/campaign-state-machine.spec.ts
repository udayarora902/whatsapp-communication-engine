import { CampaignStatus } from '@prisma/client';
import { InvalidStateDomainError } from '../../common/errors/domain.errors';
import {
  CAMPAIGN_TRANSITIONS,
  assertDeletable,
  assertEditable,
  assertTransition,
  canTransition,
  isTerminal,
  timestampFieldFor,
} from './campaign-state-machine';

describe('campaign state machine', () => {
  it('allows the documented happy path', () => {
    const path: CampaignStatus[] = [
      'DRAFT',
      'PENDING_APPROVAL',
      'SCHEDULED',
      'QUEUING',
      'RUNNING',
      'PAUSED',
      'RUNNING',
      'COMPLETED',
    ];
    for (let i = 1; i < path.length; i += 1) {
      expect(canTransition(path[i - 1], path[i])).toBe(true);
    }
  });

  it('allows starting a draft directly and cancelling from every non terminal state', () => {
    expect(canTransition('DRAFT', 'QUEUING')).toBe(true);
    for (const status of Object.keys(CAMPAIGN_TRANSITIONS) as CampaignStatus[]) {
      if (!isTerminal(status)) {
        expect(canTransition(status, 'CANCELLED')).toBe(true);
      }
    }
  });

  it('rejects transitions out of terminal states and skipping steps', () => {
    expect(canTransition('COMPLETED', 'RUNNING')).toBe(false);
    expect(canTransition('CANCELLED', 'DRAFT')).toBe(false);
    expect(canTransition('FAILED', 'QUEUING')).toBe(false);
    expect(canTransition('DRAFT', 'RUNNING')).toBe(false);
    expect(canTransition('PAUSED', 'COMPLETED')).toBe(false);
    expect(() => assertTransition('DRAFT', 'RUNNING')).toThrow(InvalidStateDomainError);
    expect(() => assertTransition('DRAFT', 'QUEUING')).not.toThrow();
  });

  it('only allows editing drafts, pending approvals and scheduled campaigns', () => {
    expect(() => assertEditable('DRAFT')).not.toThrow();
    expect(() => assertEditable('PENDING_APPROVAL')).not.toThrow();
    expect(() => assertEditable('SCHEDULED')).not.toThrow();
    expect(() => assertEditable('RUNNING')).toThrow(InvalidStateDomainError);
    expect(() => assertEditable('COMPLETED')).toThrow(InvalidStateDomainError);
  });

  it('only allows deleting drafts', () => {
    expect(() => assertDeletable('DRAFT')).not.toThrow();
    expect(() => assertDeletable('SCHEDULED')).toThrow(InvalidStateDomainError);
  });

  it('maps statuses to their timestamp columns', () => {
    expect(timestampFieldFor('RUNNING')).toBe('startedAt');
    expect(timestampFieldFor('PAUSED')).toBe('pausedAt');
    expect(timestampFieldFor('COMPLETED')).toBe('completedAt');
    expect(timestampFieldFor('CANCELLED')).toBe('cancelledAt');
    expect(timestampFieldFor('DRAFT')).toBeNull();
  });
});
