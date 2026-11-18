import { isCompleteUrl, trackableButtonParameters } from './campaign-link-tracking';

describe('campaign link tracking helpers', () => {
  it('detects complete URLs only', () => {
    expect(isCompleteUrl('https://shop.example.com/sale?x=1')).toBe(true);
    expect(isCompleteUrl('http://localhost:3000/a')).toBe(true);
    expect(isCompleteUrl('summer-sale')).toBe(false);
    expect(isCompleteUrl('?code=X')).toBe(false);
    expect(isCompleteUrl('/path/only')).toBe(false);
    expect(isCompleteUrl('ftp://example.com/file')).toBe(false);
    expect(isCompleteUrl(' https://example.com')).toBe(false);
    expect(isCompleteUrl('https://example.com/a b')).toBe(false);
    expect(isCompleteUrl('https://intranet/x')).toBe(false);
    expect(isCompleteUrl(undefined)).toBe(false);
  });

  it('finds URL button parameters that hold complete URLs', () => {
    const refs = trackableButtonParameters([
      { type: 'body', parameters: [{ type: 'text', value: 'https://body.example.com' }] },
      { type: 'button', subType: 'url', index: 0, parameters: [{ type: 'text', value: 'sale' }] },
      {
        type: 'button',
        subType: 'url',
        index: 1,
        parameters: [{ type: 'text', value: 'https://shop.example.com/p/1' }],
      },
      {
        type: 'button',
        subType: 'quick_reply',
        index: 2,
        parameters: [{ type: 'payload', value: 'https://not.a.url.button' }],
      },
    ]);
    expect(refs).toEqual([
      { componentIndex: 2, parameterIndex: 0, value: 'https://shop.example.com/p/1' },
    ]);
    expect(trackableButtonParameters(undefined)).toEqual([]);
  });
});
