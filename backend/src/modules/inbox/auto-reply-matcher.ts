import { AutoReplyMatch } from '@prisma/client';

export const MAX_REGEX_LENGTH = 200;
// Regex rules only see a bounded prefix so a long message cannot make matching slow.
const MAX_REGEX_INPUT = 1000;

export interface MatchableRule {
  id: string;
  matchType: AutoReplyMatch;
  keywords: string[];
  channelIds: string[];
  priority: number;
  createdAt?: Date;
}

export interface MatchInput {
  channelId?: string | null;
  text?: string | null;
  replyId?: string | null;
  replyTitle?: string | null;
}

// Lower case, accents removed and whitespace collapsed, so "Café  HOURS" equals "cafe hours".
export function normalizeForMatch(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const WORD = '[\\p{L}\\p{N}_]';

function containsWord(haystack: string, needle: string): boolean {
  return new RegExp(`(?<!${WORD})${escapeRegex(needle)}(?!${WORD})`, 'u').test(haystack);
}

function startsWithWord(haystack: string, needle: string): boolean {
  return new RegExp(`^${escapeRegex(needle)}(?!${WORD})`, 'u').test(haystack);
}

// Rejects patterns whose shape is known to backtrack exponentially: a quantified group that itself
// contains a quantifier or an alternation, such as (a+)+, (\w*)*, (a|aa)+ or (.*a){10}.
export function isCatastrophicRegex(pattern: string): boolean {
  const stripped = pattern.replace(/\\./g, 'x').replace(/\[[^\]]*\]/g, 'x');
  const stack: Array<{ risky: boolean }> = [];
  for (let i = 0; i < stripped.length; i += 1) {
    const char = stripped[i];
    if (char === '(') {
      stack.push({ risky: false });
    } else if (char === ')') {
      const group = stack.pop();
      const next = stripped[i + 1];
      if (group?.risky && (next === '*' || next === '+' || next === '{')) {
        return true;
      }
      if (group?.risky && stack.length > 0) {
        stack[stack.length - 1].risky = true;
      }
    } else if ((char === '*' || char === '+' || char === '{' || char === '|') && stack.length > 0) {
      stack[stack.length - 1].risky = true;
    }
  }
  return false;
}

export type RegexProblem = 'too_long' | 'catastrophic' | 'invalid';

export function regexProblem(pattern: string): RegexProblem | null {
  if (pattern.length > MAX_REGEX_LENGTH) {
    return 'too_long';
  }
  if (isCatastrophicRegex(pattern)) {
    return 'catastrophic';
  }
  try {
    new RegExp(pattern, 'iu');
    return null;
  } catch {
    return 'invalid';
  }
}

function candidates(input: MatchInput): string[] {
  return [input.text, input.replyId, input.replyTitle]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map(normalizeForMatch);
}

function keywordMatches(matchType: AutoReplyMatch, keyword: string, value: string): boolean {
  if (matchType === AutoReplyMatch.REGEX) {
    if (regexProblem(keyword)) {
      return false;
    }
    // Only accents are stripped from the pattern, because lower casing would flip classes like D.
    const pattern = keyword.normalize('NFD').replace(/\p{M}+/gu, '');
    return new RegExp(pattern, 'iu').test(value.slice(0, MAX_REGEX_INPUT));
  }
  const needle = normalizeForMatch(keyword);
  if (!needle) {
    return false;
  }
  switch (matchType) {
    case AutoReplyMatch.EXACT:
      return value === needle;
    case AutoReplyMatch.STARTS_WITH:
      return startsWithWord(value, needle);
    case AutoReplyMatch.CONTAINS:
      return containsWord(value, needle);
    default:
      return false;
  }
}

// Text, button reply id and button reply title are all tested, so a rule keyed on "track_order"
// fires for a tapped button as well as a typed message.
export function ruleMatches(rule: MatchableRule, input: MatchInput): boolean {
  if (
    rule.channelIds.length > 0 &&
    (!input.channelId || !rule.channelIds.includes(input.channelId))
  ) {
    return false;
  }
  const values = candidates(input);
  if (values.length === 0) {
    return false;
  }
  if (rule.matchType === AutoReplyMatch.ANY) {
    return true;
  }
  return rule.keywords.some((keyword) =>
    values.some((value) => keywordMatches(rule.matchType, keyword, value)),
  );
}

// Lower priority numbers run first; ties go to the older rule so the order is stable.
export function sortRules<T extends MatchableRule>(rules: T[]): T[] {
  return [...rules].sort(
    (a, b) =>
      a.priority - b.priority ||
      (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0) ||
      a.id.localeCompare(b.id),
  );
}

export function findMatchingRules<T extends MatchableRule>(rules: T[], input: MatchInput): T[] {
  return sortRules(rules).filter((rule) => ruleMatches(rule, input));
}
