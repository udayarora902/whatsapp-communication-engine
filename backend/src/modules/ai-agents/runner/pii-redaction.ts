import { LlmMessage } from '../llm/llm-provider.interface';

export const REDACTED_EMAIL = '[email]';
export const REDACTED_PHONE = '[phone]';
export const REDACTED_CARD = '[card]';

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
// Thirteen to nineteen digits, optionally grouped by single spaces or dashes, covers payment
// card numbers without catching order numbers or amounts.
const CARD = /\b\d(?:[ -]?\d){12,18}\b/g;
// A digit run with common separators and an optional leading plus or bracket. Matches are only
// masked when they hold seven to fifteen digits and do not look like a date, so order ids,
// quantities and years are left alone.
const PHONE = /(?:\+|\()?\d[\d ().-]{5,20}\d/g;
const DATE = /^(\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})$/;

function digitCount(text: string): number {
  return (text.match(/\d/g) ?? []).length;
}

// Cards are masked first so their digit runs are not mistaken for phone numbers, then emails,
// then anything phone shaped with enough digits.
export function redactPii(text: string): string {
  return text
    .replace(CARD, REDACTED_CARD)
    .replace(EMAIL, REDACTED_EMAIL)
    .replace(PHONE, (match) => {
      const digits = digitCount(match);
      return digits >= 7 && digits <= 15 && !DATE.test(match) ? REDACTED_PHONE : match;
    });
}

export function redactTranscript(messages: LlmMessage[]): LlmMessage[] {
  return messages.map((message) => ({ ...message, content: redactPii(message.content) }));
}
