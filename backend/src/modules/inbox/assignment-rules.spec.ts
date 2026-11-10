import { matchAssignmentRule, normalizeAssignmentRules } from './assignment-rules';

describe('assignment rules', () => {
  const rules = normalizeAssignmentRules([
    { channelId: 'ch1', keyword: 'Refund', teamId: 'billing' },
    { keyword: 'order', teamId: 'orders', strategy: 'LEAST_BUSY' },
    { channelId: 'ch2', teamId: 'sales' },
    { teamId: '' },
    'garbage',
    { keyword: 'x', strategy: 'NOPE', teamId: 'misc' },
  ]);

  it('drops malformed entries and unknown strategies', () => {
    expect(rules).toHaveLength(4);
    expect(rules[1].strategy).toBe('LEAST_BUSY');
    expect(rules[3]).toEqual({ keyword: 'x', teamId: 'misc' });
  });

  it('matches channel and keyword case insensitively, first rule wins', () => {
    expect(matchAssignmentRule(rules, { channelId: 'ch1', text: 'I want a REFUND' })?.teamId).toBe(
      'billing',
    );
    expect(
      matchAssignmentRule(rules, { channelId: 'ch9', text: 'where is my order' })?.teamId,
    ).toBe('orders');
  });

  it('never matches keyword rules without text and honours channel only rules', () => {
    expect(matchAssignmentRule(rules, { channelId: 'ch1' })).toBeNull();
    expect(matchAssignmentRule(rules, { channelId: 'ch2' })?.teamId).toBe('sales');
    expect(matchAssignmentRule(rules, { channelId: 'ch2', text: 'hello' })?.teamId).toBe('sales');
  });

  it('returns null when nothing matches', () => {
    expect(matchAssignmentRule(rules, { channelId: 'ch3', text: 'hi' })).toBeNull();
    expect(matchAssignmentRule([], { channelId: 'ch1', text: 'refund' })).toBeNull();
  });
});
