import { AutoReplyMatch } from '@prisma/client';
import {
  MatchableRule,
  findMatchingRules,
  isCatastrophicRegex,
  normalizeForMatch,
  regexProblem,
  ruleMatches,
} from './auto-reply-matcher';

const rule = (
  matchType: AutoReplyMatch,
  keywords: string[],
  overrides: Partial<MatchableRule> = {},
): MatchableRule => ({
  id: 'r1',
  matchType,
  keywords,
  channelIds: [],
  priority: 100,
  ...overrides,
});

describe('auto reply matcher', () => {
  it('normalizes case, accents and whitespace', () => {
    expect(normalizeForMatch('  Café   HOURS\n')).toBe('cafe hours');
    expect(normalizeForMatch('Ñandú')).toBe('nandu');
  });

  it('matches EXACT on the whole normalized message', () => {
    const exact = rule('EXACT', ['Opening hours']);
    expect(ruleMatches(exact, { text: 'opening   HOURS' })).toBe(true);
    expect(ruleMatches(exact, { text: 'opening hours please' })).toBe(false);
  });

  it('matches CONTAINS on whole words only, accent insensitive', () => {
    const contains = rule('CONTAINS', ['price', 'menú']);
    expect(ruleMatches(contains, { text: 'What is the PRICE?' })).toBe(true);
    expect(ruleMatches(contains, { text: 'send the menu' })).toBe(true);
    expect(ruleMatches(contains, { text: 'pricey stuff' })).toBe(false);
    expect(ruleMatches(contains, { text: 'overprice' })).toBe(false);
    expect(ruleMatches(rule('CONTAINS', ['track order']), { text: 'pls track  order 12' })).toBe(
      true,
    );
  });

  it('matches STARTS_WITH at a word boundary', () => {
    const starts = rule('STARTS_WITH', ['hi']);
    expect(ruleMatches(starts, { text: 'Hi there' })).toBe(true);
    expect(ruleMatches(starts, { text: 'hi' })).toBe(true);
    expect(ruleMatches(starts, { text: 'hiring?' })).toBe(false);
    expect(ruleMatches(starts, { text: 'oh hi' })).toBe(false);
  });

  it('matches REGEX case insensitively and keeps escape classes intact', () => {
    const orderId = rule('REGEX', ['^order\\s+#?\\d{4,}$']);
    expect(ruleMatches(orderId, { text: 'ORDER #12345' })).toBe(true);
    expect(ruleMatches(orderId, { text: 'order abc' })).toBe(false);
    expect(ruleMatches(rule('REGEX', ['^\\D+$']), { text: 'no digits' })).toBe(true);
    expect(ruleMatches(rule('REGEX', ['(a+)+$']), { text: 'aaaa' })).toBe(false);
  });

  it('matches ANY on any non empty content', () => {
    expect(ruleMatches(rule('ANY', []), { text: 'anything' })).toBe(true);
    expect(ruleMatches(rule('ANY', []), { replyId: 'btn_1' })).toBe(true);
    expect(ruleMatches(rule('ANY', []), { text: '   ' })).toBe(false);
  });

  it('tests button reply ids and titles as well as text', () => {
    const button = rule('EXACT', ['track_order']);
    expect(ruleMatches(button, { text: null, replyId: 'track_order', replyTitle: 'Track' })).toBe(
      true,
    );
    expect(ruleMatches(rule('CONTAINS', ['refund']), { replyTitle: 'Ask for refund' })).toBe(true);
  });

  it('honours channel restrictions', () => {
    const scoped = rule('ANY', [], { channelIds: ['c1'] });
    expect(ruleMatches(scoped, { channelId: 'c1', text: 'x' })).toBe(true);
    expect(ruleMatches(scoped, { channelId: 'c2', text: 'x' })).toBe(false);
    expect(ruleMatches(scoped, { text: 'x' })).toBe(false);
  });

  it('orders matches by priority then age', () => {
    const rules = [
      rule('ANY', [], { id: 'late', priority: 10, createdAt: new Date(2000) }),
      rule('ANY', [], { id: 'early', priority: 10, createdAt: new Date(1000) }),
      rule('ANY', [], { id: 'first', priority: 1 }),
      rule('EXACT', ['nope'], { id: 'miss', priority: 0 }),
    ];
    expect(findMatchingRules(rules, { text: 'hello' }).map((r) => r.id)).toEqual([
      'first',
      'early',
      'late',
    ]);
  });

  describe('regex safety', () => {
    it.each(['(a+)+', '(\\w*)*b', '(a|aa)+', '(.*a){10}', '((ab)+)+', '(?:x+y?)+'])(
      'rejects catastrophic pattern %s',
      (pattern) => {
        expect(isCatastrophicRegex(pattern)).toBe(true);
        expect(regexProblem(pattern)).toBe('catastrophic');
      },
    );

    it.each(['^hi$', '(hello)+', 'order\\s+\\d+', '[a+]+', '\\(a+\\)+', '(ab)?c', '(a+)?'])(
      'accepts safe pattern %s',
      (pattern) => {
        expect(isCatastrophicRegex(pattern)).toBe(false);
        expect(regexProblem(pattern)).toBeNull();
      },
    );

    it('rejects long and invalid patterns', () => {
      expect(regexProblem('a'.repeat(201))).toBe('too_long');
      expect(regexProblem('(unclosed')).toBe('invalid');
    });
  });
});
