import { normalizeEscalationRules, normalizeResponseRules } from '../ai-agents.types';
import {
  detectKeywordEscalation,
  isLowConfidence,
  postProcessReply,
  stripEscalateToken,
  turnLimitReason,
} from './escalation';

describe('escalation rules', () => {
  it('detects configured keywords case insensitively', () => {
    const rules = normalizeEscalationRules({ keywords: ['Refund', 'lawyer'] });
    expect(detectKeywordEscalation('I want a REFUND now', rules)).toBe(true);
    expect(detectKeywordEscalation('hello', rules)).toBe(false);
    expect(detectKeywordEscalation('anything', normalizeEscalationRules({}))).toBe(false);
  });

  it('applies the turn limits', () => {
    expect(turnLimitReason(20, 20, normalizeEscalationRules({}))).toBe('max_turns');
    expect(turnLimitReason(3, 20, normalizeEscalationRules({ afterTurns: 3 }))).toBe('after_turns');
    expect(turnLimitReason(2, 20, normalizeEscalationRules({ afterTurns: 3 }))).toBeUndefined();
  });

  it('flags low confidence replies', () => {
    expect(isLowConfidence("I'm not sure about that")).toBe(true);
    expect(isLowConfidence('')).toBe(true);
    expect(isLowConfidence('Your order shipped yesterday.')).toBe(false);
  });

  it('strips the ESCALATE token', () => {
    expect(stripEscalateToken('Let me get a human. ESCALATE')).toEqual({
      text: 'Let me get a human.',
      escalated: true,
    });
    expect(stripEscalateToken('All good')).toEqual({ text: 'All good', escalated: false });
    expect(stripEscalateToken('ESCALATED is a word').escalated).toBe(false);
  });

  it('post processes replies with fallback and truncation', () => {
    const rules = normalizeResponseRules({
      maxMessageLength: 40,
      fallbackMessage: 'Fallback text',
    });
    expect(postProcessReply('ESCALATE', rules)).toEqual({
      text: 'Fallback text',
      escalated: true,
      usedFallback: true,
    });
    const long = postProcessReply(
      'First sentence here. Second sentence is long enough to be cut off.',
      rules,
    );
    expect(long.text).toBe('First sentence here.');
    expect(long.text.length).toBeLessThanOrEqual(40);
    expect(long.usedFallback).toBe(false);
  });
});
