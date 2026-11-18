import {
  appendReferenceToken,
  buildReferenceToken,
  buildWaMeUrl,
  parseReferenceToken,
  widgetReferenceCode,
} from './reference-token';
import { generatePublicKey, generateSlug } from './random-codes';

describe('reference tokens', () => {
  it('builds the token on its own line after the prefilled text', () => {
    expect(buildReferenceToken('AB12CD34')).toBe('(ref: AB12CD34)');
    expect(appendReferenceToken('Hi, I want to order', 'AB12CD34')).toBe(
      'Hi, I want to order\n(ref: AB12CD34)',
    );
    expect(appendReferenceToken(null, 'AB12CD34')).toBe('(ref: AB12CD34)');
  });

  it('parses entry link tokens anywhere in the message, ignoring case', () => {
    expect(parseReferenceToken('Hello\n(ref: AB12CD34)')).toEqual({
      kind: 'entry_link',
      slug: 'AB12CD34',
    });
    expect(parseReferenceToken('hi (ref:ab12cd34 ) thanks')).toEqual({
      kind: 'entry_link',
      slug: 'AB12CD34',
    });
  });

  it('parses widget tokens and keeps the key case', () => {
    const code = widgetReferenceCode('AbCdEfGhIjKlMnOpQrStUvWx');
    expect(code).toBe('W-AbCdEfGhIj');
    expect(parseReferenceToken(appendReferenceToken('Hi', code))).toEqual({
      kind: 'widget',
      publicKeyPrefix: 'AbCdEfGhIj',
    });
  });

  it('ignores text without a well formed token', () => {
    expect(parseReferenceToken(null)).toBeNull();
    expect(parseReferenceToken('ref AB12CD34')).toBeNull();
    expect(parseReferenceToken('(ref: SHORT)')).toBeNull();
    expect(parseReferenceToken('(ref: AB12CD34X)')).toBeNull();
  });

  it('round trips through the wa.me URL encoding', () => {
    const url = buildWaMeUrl('15551234567', appendReferenceToken('Hi & hello', 'AB12CD34'));
    expect(url).toBe('https://wa.me/15551234567?text=Hi%20%26%20hello%0A(ref%3A%20AB12CD34)');
    const text = new URL(url).searchParams.get('text');
    expect(parseReferenceToken(text)).toEqual({ kind: 'entry_link', slug: 'AB12CD34' });
  });

  it('generates slugs and public keys of the documented shape', () => {
    expect(generateSlug()).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    expect(generatePublicKey()).toMatch(/^[A-Za-z0-9]{24}$/);
  });
});
