import { isValidAllowedOrigin, originMatches } from './origin-match';

describe('allowed origin validation', () => {
  it('accepts https origins with optional wildcard and port', () => {
    expect(isValidAllowedOrigin('https://example.com')).toBe(true);
    expect(isValidAllowedOrigin('https://shop.example.co.uk')).toBe(true);
    expect(isValidAllowedOrigin('https://*.example.com')).toBe(true);
    expect(isValidAllowedOrigin('https://example.com:8443')).toBe(true);
    expect(isValidAllowedOrigin('HTTPS://Example.com/')).toBe(true);
  });

  it('rejects plain http, bare wildcards, paths and inner wildcards', () => {
    expect(isValidAllowedOrigin('http://example.com')).toBe(false);
    expect(isValidAllowedOrigin('*')).toBe(false);
    expect(isValidAllowedOrigin('https://*')).toBe(false);
    expect(isValidAllowedOrigin('https://*.com')).toBe(false);
    expect(isValidAllowedOrigin('https://example.com/path')).toBe(false);
    expect(isValidAllowedOrigin('https://shop.*.example.com')).toBe(false);
  });
});

describe('origin matching', () => {
  const allowed = ['https://example.com', 'https://*.shop.io', 'https://dev.test.com:8443'];

  it('matches exact origins case insensitively', () => {
    expect(originMatches('https://example.com', allowed)).toBe(true);
    expect(originMatches('https://EXAMPLE.com', allowed)).toBe(true);
    expect(originMatches('https://www.example.com', allowed)).toBe(false);
  });

  it('matches wildcard subdomains at any depth but not the apex', () => {
    expect(originMatches('https://a.shop.io', allowed)).toBe(true);
    expect(originMatches('https://a.b.shop.io', allowed)).toBe(true);
    expect(originMatches('https://shop.io', allowed)).toBe(false);
    expect(originMatches('https://evilshop.io', allowed)).toBe(false);
    expect(originMatches('https://a.shop.io.evil.com', allowed)).toBe(false);
  });

  it('requires https and the same port', () => {
    expect(originMatches('http://example.com', allowed)).toBe(false);
    expect(originMatches('https://example.com:444', allowed)).toBe(false);
    expect(originMatches('https://dev.test.com:8443', allowed)).toBe(true);
    expect(originMatches('https://dev.test.com', allowed)).toBe(false);
  });

  it('rejects missing, null and malformed origins', () => {
    expect(originMatches(undefined, allowed)).toBe(false);
    expect(originMatches('null', allowed)).toBe(false);
    expect(originMatches('not a url', allowed)).toBe(false);
    expect(originMatches('https://example.com/path', allowed)).toBe(false);
  });
});
