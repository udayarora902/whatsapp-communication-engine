import { keywordSettingsFromOrganization, matchKeywordIntent } from './opt-out-keywords';

describe('matchKeywordIntent', () => {
  it('matches default opt-out keywords ignoring case, whitespace and punctuation', () => {
    expect(matchKeywordIntent('STOP')).toBe('opt_out');
    expect(matchKeywordIntent('  stop. ')).toBe('opt_out');
    expect(matchKeywordIntent('Unsubscribe!')).toBe('opt_out');
    expect(matchKeywordIntent('cancel')).toBe('opt_out');
  });

  it('matches default opt-in keywords', () => {
    expect(matchKeywordIntent('start')).toBe('opt_in');
    expect(matchKeywordIntent('SUBSCRIBE')).toBe('opt_in');
  });

  it('does not match keywords embedded in sentences', () => {
    expect(matchKeywordIntent('please do not stop my order')).toBeNull();
    expect(matchKeywordIntent('I want to cancel my order')).toBeNull();
  });

  it('returns null for empty or missing text', () => {
    expect(matchKeywordIntent('')).toBeNull();
    expect(matchKeywordIntent(null)).toBeNull();
    expect(matchKeywordIntent(undefined)).toBeNull();
  });

  it('honours configurable organization keywords, including multi-word ones', () => {
    const settings = keywordSettingsFromOrganization({
      contactsOptOutKeywords: ['band karo', 'NAHI'],
      contactsOptInKeywords: ['haan'],
      other: 'ignored',
    });
    expect(matchKeywordIntent('Band   Karo', settings)).toBe('opt_out');
    expect(matchKeywordIntent('nahi', settings)).toBe('opt_out');
    expect(matchKeywordIntent('Haan!', settings)).toBe('opt_in');
    expect(matchKeywordIntent('stop', settings)).toBe('opt_out');
  });

  it('ignores malformed settings', () => {
    expect(keywordSettingsFromOrganization(null)).toEqual({});
    expect(keywordSettingsFromOrganization({ contactsOptOutKeywords: 'STOP' })).toEqual({
      optOutKeywords: undefined,
      optInKeywords: undefined,
    });
    expect(keywordSettingsFromOrganization({ contactsOptOutKeywords: ['x', 3] })).toEqual({
      optOutKeywords: ['x'],
      optInKeywords: undefined,
    });
  });
});
