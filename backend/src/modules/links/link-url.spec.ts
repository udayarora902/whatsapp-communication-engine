import {
  CODE_LENGTH,
  findUrls,
  generateCode,
  isDynamicUrl,
  isShortLink,
  mergeUtm,
  normalizeUtm,
  parseSafeTarget,
  replaceUrls,
  trimUrlCandidate,
  UnsafeTargetError,
} from './link-url';

const urls = (text: string) => findUrls(text).map((m) => m.url);

describe('findUrls', () => {
  it('stops at whitespace and strips sentence punctuation', () => {
    expect(urls('Shop now at https://shop.example.com/sale. Hurry!')).toEqual([
      'https://shop.example.com/sale',
    ]);
    expect(urls('Links: https://a.com/x, https://b.com/y; and https://c.com?')).toEqual([
      'https://a.com/x',
      'https://b.com/y',
      'https://c.com',
    ]);
  });

  it('drops unbalanced closing parentheses but keeps balanced ones', () => {
    expect(urls('(see https://example.com/page)')).toEqual(['https://example.com/page']);
    expect(urls('Wiki https://en.wikipedia.org/wiki/Foo_(bar) ok')).toEqual([
      'https://en.wikipedia.org/wiki/Foo_(bar)',
    ]);
    expect(urls('(https://en.wikipedia.org/wiki/Foo_(bar))')).toEqual([
      'https://en.wikipedia.org/wiki/Foo_(bar)',
    ]);
  });

  it('keeps query strings and fragments intact', () => {
    expect(urls('Go https://x.io/p?a=1&b=two#top now')).toEqual(['https://x.io/p?a=1&b=two#top']);
  });

  it('strips WhatsApp formatting markers and quotes', () => {
    expect(urls('*https://x.io/deal* and "http://y.io/a"')).toEqual([
      'https://x.io/deal',
      'http://y.io/a',
    ]);
  });

  it('ignores non http schemes and bare domains', () => {
    expect(urls('mailto:a@b.com ftp://x.com example.com https://')).toEqual([]);
  });

  it('records positions so replacements are exact', () => {
    const text = 'A https://a.com B https://a.com C https://a.com/longer';
    const matches = findUrls(text);
    const out = replaceUrls(text, matches, new Map([['https://a.com', 'S1']]));
    expect(out).toBe('A S1 B S1 C https://a.com/longer');
  });
});

describe('trimUrlCandidate', () => {
  it('handles nested trailing punctuation', () => {
    expect(trimUrlCandidate('https://a.com/x).')).toBe('https://a.com/x');
    expect(trimUrlCandidate('https://a.com/x]...')).toBe('https://a.com/x');
  });
});

describe('isShortLink and isDynamicUrl', () => {
  it('detects already shortened links', () => {
    expect(isShortLink('https://qr.example/l/Ab12Cd34', 'https://qr.example/l/')).toBe(true);
    expect(isShortLink('https://qr.example/lx/Ab12', 'https://qr.example/l')).toBe(false);
  });

  it('detects template placeholders', () => {
    expect(isDynamicUrl('https://x.com/o/{{1}}')).toBe(true);
    expect(isDynamicUrl('https://x.com/o/1')).toBe(false);
  });
});

describe('parseSafeTarget', () => {
  it('accepts public http and https targets', () => {
    expect(parseSafeTarget('https://shop.example.com/a').hostname).toBe('shop.example.com');
    expect(parseSafeTarget('http://93.184.216.34/a').hostname).toBe('93.184.216.34');
  });

  it.each([
    'javascript:alert(1)',
    'ftp://example.com/file',
    'https://localhost/admin',
    'http://127.0.0.1:8080',
    'http://10.1.2.3/',
    'http://192.168.0.1/',
    'http://169.254.169.254/latest/meta-data',
    'http://[::1]/',
    'http://intranet/',
    'https://db.internal/x',
    'https://printer.local/',
    'https://user:pass@example.com/',
    'not a url',
  ])('rejects %s', (target) => {
    expect(() => parseSafeTarget(target)).toThrow(UnsafeTargetError);
  });
});

describe('UTM handling', () => {
  const defaults = { utm_source: 'whatsapp-communication-engine', utm_medium: 'whatsapp', utm_campaign: 'diwali' };

  it('adds defaults to a clean URL', () => {
    const { url, utm } = mergeUtm(new URL('https://a.com/p?x=1'), defaults, {});
    expect(url.searchParams.get('x')).toBe('1');
    expect(utm).toEqual(defaults);
  });

  it('keeps hand written parameters over defaults and lets callers override both', () => {
    const { url, utm } = mergeUtm(
      new URL('https://a.com/p?utm_source=insta&utm_medium=bio'),
      defaults,
      { utm_medium: 'broadcast', utm_content: 'hero' },
    );
    expect(url.searchParams.get('utm_source')).toBe('insta');
    expect(utm).toEqual({
      utm_source: 'insta',
      utm_medium: 'broadcast',
      utm_campaign: 'diwali',
      utm_content: 'hero',
    });
  });

  it('normalizes caller keys and drops empty or invalid ones', () => {
    expect(normalizeUtm({ source: 'fb', utm_term: 'x', content: ' ', 'bad key': 'v' })).toEqual({
      utm_source: 'fb',
      utm_term: 'x',
    });
  });
});

describe('generateCode', () => {
  it('produces URL safe codes of fixed length', () => {
    const codes = new Set(Array.from({ length: 500 }, () => generateCode()));
    expect(codes.size).toBe(500);
    for (const code of codes) {
      expect(code).toMatch(new RegExp(`^[A-Za-z0-9]{${CODE_LENGTH}}$`));
    }
  });
});
