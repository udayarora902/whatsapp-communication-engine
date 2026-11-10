import { SKIP_REASONS, classifyRecipient, classifyRecipients } from './campaign-exclusions';

const base = {
  id: 'c1',
  phoneE164: '+919876543210',
  optInStatus: 'OPTED_IN' as const,
  deletedAt: null,
};

describe('campaign exclusions', () => {
  it('accepts a valid opted in contact and normalizes the phone', () => {
    const decision = classifyRecipient({ ...base, phoneE164: '91 98765 43210' }, new Set());
    expect(decision).toEqual({ contactId: 'c1', phoneE164: '+919876543210', skippedReason: null });
  });

  it('skips deleted contacts first', () => {
    const decision = classifyRecipient(
      { ...base, deletedAt: new Date(), optInStatus: 'OPTED_OUT' },
      new Set(),
    );
    expect(decision.skippedReason).toBe(SKIP_REASONS.DELETED);
  });

  it('skips opted out contacts', () => {
    expect(classifyRecipient({ ...base, optInStatus: 'OPTED_OUT' }, new Set()).skippedReason).toBe(
      SKIP_REASONS.OPTED_OUT,
    );
  });

  it('skips contacts with unparseable phone numbers', () => {
    expect(classifyRecipient({ ...base, phoneE164: '12' }, new Set()).skippedReason).toBe(
      SKIP_REASONS.INVALID_PHONE,
    );
  });

  it('skips suppressed numbers', () => {
    const decision = classifyRecipient(base, new Set(['+919876543210']));
    expect(decision.skippedReason).toBe(SKIP_REASONS.SUPPRESSED);
  });

  it('treats UNKNOWN opt in status as eligible and classifies lists', () => {
    const decisions = classifyRecipients(
      [
        { ...base, optInStatus: 'UNKNOWN' },
        { ...base, id: 'c2', phoneE164: '+14155550100' },
      ],
      new Set(['+14155550100']),
    );
    expect(decisions.map((d) => d.skippedReason)).toEqual([null, SKIP_REASONS.SUPPRESSED]);
  });
});
