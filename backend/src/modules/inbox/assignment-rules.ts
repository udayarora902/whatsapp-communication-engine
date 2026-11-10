import { AssignmentStrategy } from '@prisma/client';
import { InboxAssignmentRule } from './inbox.types';

export interface RuleMatchInput {
  channelId: string;
  text?: string | null;
}

const STRATEGIES = new Set<string>(Object.values(AssignmentStrategy));

// Settings come from JSON written by tenants, so every entry is checked before it is trusted.
export function normalizeAssignmentRules(raw: unknown): InboxAssignmentRule[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const rules: InboxAssignmentRule[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') {
      continue;
    }
    const record = entry as Record<string, unknown>;
    if (typeof record.teamId !== 'string' || record.teamId.length === 0) {
      continue;
    }
    const rule: InboxAssignmentRule = { teamId: record.teamId };
    if (typeof record.channelId === 'string' && record.channelId.length > 0) {
      rule.channelId = record.channelId;
    }
    if (typeof record.keyword === 'string' && record.keyword.trim().length > 0) {
      rule.keyword = record.keyword.trim();
    }
    if (typeof record.strategy === 'string' && STRATEGIES.has(record.strategy)) {
      rule.strategy = record.strategy as AssignmentStrategy;
    }
    rules.push(rule);
  }
  return rules;
}

// Rules are evaluated in order and the first match wins. A keyword rule can only match when
// there is message text to inspect, so it never fires on bare conversation creation.
export function matchAssignmentRule(
  rules: InboxAssignmentRule[],
  input: RuleMatchInput,
): InboxAssignmentRule | null {
  const text = (input.text ?? '').toLowerCase();
  for (const rule of rules) {
    if (rule.channelId && rule.channelId !== input.channelId) {
      continue;
    }
    if (rule.keyword) {
      if (text.length === 0 || !text.includes(rule.keyword.toLowerCase())) {
        continue;
      }
    }
    return rule;
  }
  return null;
}
