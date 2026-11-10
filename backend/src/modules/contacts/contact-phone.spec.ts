import {
  normalizeContactPhone,
  toInternationalForm,
  tryNormalizeContactPhone,
} from './contact-phone';

describe('contact phone normalization', () => {
  it('rewrites the 00 international prefix to +', () => {
    expect(toInternationalForm('0044 20 7946 0958')).toBe('+442079460958');
    expect(toInternationalForm('+0049.30.123456')).toBe('+4930123456');
    expect(normalizeContactPhone('0044 20 7946 0958')).toBe('+442079460958');
    expect(normalizeContactPhone('00919876543210', 'US')).toBe('+919876543210');
  });

  it('keeps national numbers on the default country', () => {
    expect(normalizeContactPhone('98765 43210', 'IN')).toBe('+919876543210');
    expect(normalizeContactPhone('(415) 555-2671', 'US')).toBe('+14155552671');
  });

  it('returns null for garbage in the try variant', () => {
    expect(tryNormalizeContactPhone('not a phone')).toBeNull();
    expect(() => normalizeContactPhone('12')).toThrow();
  });
});
