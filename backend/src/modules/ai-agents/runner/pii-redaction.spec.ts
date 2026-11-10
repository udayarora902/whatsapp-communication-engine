import { redactPii, redactTranscript } from './pii-redaction';

describe('redactPii', () => {
  it('masks email addresses', () => {
    expect(redactPii('Mail me at priya.s+shop@example.co.in please')).toBe(
      'Mail me at [email] please',
    );
  });

  it('masks international and local phone numbers', () => {
    expect(redactPii('Call +91 98765 43210 now')).toBe('Call [phone] now');
    expect(redactPii('My number is (415) 555-0134.')).toBe('My number is [phone].');
    expect(redactPii('whatsapp 9876543210')).toBe('whatsapp [phone]');
  });

  it('masks card like digit runs with or without separators', () => {
    expect(redactPii('card 4111 1111 1111 1111 exp 12/29')).toBe('card [card] exp 12/29');
    expect(redactPii('4111-1111-1111-1111')).toBe('[card]');
    expect(redactPii('5500000000000004')).toBe('[card]');
  });

  it('leaves short numbers such as order ids, prices and dates alone', () => {
    const text = 'Order 4521 costs 1299 rupees, placed on 2026-11-30 for 2 items.';
    expect(redactPii(text)).toBe(text);
  });

  it('redacts every message in a transcript without mutating the input', () => {
    const transcript = [
      { role: 'user' as const, content: 'I am a@b.io' },
      { role: 'assistant' as const, content: 'Thanks' },
    ];
    const redacted = redactTranscript(transcript);
    expect(redacted[0].content).toBe('I am [email]');
    expect(redacted[1].content).toBe('Thanks');
    expect(transcript[0].content).toBe('I am a@b.io');
  });
});
