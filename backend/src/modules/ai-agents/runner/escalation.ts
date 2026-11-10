import { ESCALATE_TOKEN, EscalationRules, ResponseRules } from '../ai-agents.types';

export type EscalationReason =
  | 'keyword'
  | 'max_turns'
  | 'after_turns'
  | 'tool_requested'
  | 'token'
  | 'tool_failure'
  | 'low_confidence'
  | 'budget_exhausted'
  | 'usage_limit';

const LOW_CONFIDENCE_PATTERNS = [
  /\bi (do not|don't) know\b/i,
  /\bi am not sure\b/i,
  /\bi'm not sure\b/i,
  /\bi (cannot|can't) help\b/i,
  /\bno information\b/i,
  /\bunable to (find|help|answer)\b/i,
];

export function detectKeywordEscalation(text: string, rules: EscalationRules): boolean {
  if (rules.keywords.length === 0) {
    return false;
  }
  const lower = text.toLowerCase();
  return rules.keywords.some((keyword) => lower.includes(keyword));
}

// Both limits count assistant turns already sent, so a conversation at the limit escalates
// before another model call is made.
export function turnLimitReason(
  assistantTurns: number,
  maxTurnsPerConversation: number,
  rules: EscalationRules,
): EscalationReason | undefined {
  if (maxTurnsPerConversation > 0 && assistantTurns >= maxTurnsPerConversation) {
    return 'max_turns';
  }
  if (rules.afterTurns !== undefined && assistantTurns >= rules.afterTurns) {
    return 'after_turns';
  }
  return undefined;
}

export function isLowConfidence(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length === 0 || LOW_CONFIDENCE_PATTERNS.some((p) => p.test(trimmed));
}

export function stripEscalateToken(text: string): { text: string; escalated: boolean } {
  const pattern = new RegExp(`\\b${ESCALATE_TOKEN}\\b[.!]?`, 'g');
  if (!pattern.test(text)) {
    return { text, escalated: false };
  }
  return {
    text: text
      .replace(pattern, '')
      .replace(/[ \t]{2,}/g, ' ')
      .trim(),
    escalated: true,
  };
}

export interface PostProcessedReply {
  text: string;
  escalated: boolean;
  usedFallback: boolean;
}

export function postProcessReply(raw: string, rules: ResponseRules): PostProcessedReply {
  const stripped = stripEscalateToken(raw);
  let text = stripped.text.trim();
  let usedFallback = false;
  if (text.length === 0) {
    text = rules.fallbackMessage;
    usedFallback = true;
  }
  if (text.length > rules.maxMessageLength) {
    const cut = text.slice(0, rules.maxMessageLength);
    const lastStop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('\n'));
    text = (lastStop > rules.maxMessageLength * 0.4 ? cut.slice(0, lastStop + 1) : cut).trim();
  }
  return { text, escalated: stripped.escalated, usedFallback };
}
