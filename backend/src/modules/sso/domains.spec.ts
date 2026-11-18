import {
  domainMatches,
  emailDomain,
  isPublicEmailDomain,
  normalizeDomain,
  txtRecordsContain,
  verificationRecord,
} from './domains';

describe('SSO domain helpers', () => {
  it('normalizes and validates domains', () => {
    expect(normalizeDomain(' Acme.COM. ')).toBe('acme.com');
    expect(normalizeDomain('eu.acme.co.uk')).toBe('eu.acme.co.uk');
    expect(normalizeDomain('localhost')).toBeNull();
    expect(normalizeDomain('acme..com')).toBeNull();
    expect(normalizeDomain('-acme.com')).toBeNull();
    expect(normalizeDomain('acme.com/evil')).toBeNull();
    expect(normalizeDomain('192.168.1.1')).toBeNull();
  });

  it('extracts the domain of an email address from the last at sign', () => {
    expect(emailDomain('Jane.Doe@Acme.com')).toBe('acme.com');
    expect(emailDomain('"a@b"@acme.com')).toBe('acme.com');
    expect(emailDomain('jane@')).toBeNull();
    expect(emailDomain('@acme.com')).toBeNull();
    expect(emailDomain('no-at-sign')).toBeNull();
  });

  it('matches verified domains exactly, never by suffix', () => {
    expect(domainMatches('acme.com', ['acme.com'])).toBe(true);
    expect(domainMatches('eu.acme.com', ['acme.com'])).toBe(false);
    expect(domainMatches('notacme.com', ['acme.com'])).toBe(false);
    expect(domainMatches('acme.com.evil.io', ['acme.com'])).toBe(false);
    expect(domainMatches(null, ['acme.com'])).toBe(false);
  });

  it('flags consumer mailbox domains', () => {
    expect(isPublicEmailDomain('gmail.com')).toBe(true);
    expect(isPublicEmailDomain('acme.com')).toBe(false);
  });

  it('finds the verification token in split or padded TXT records only on an exact match', () => {
    const token = 'abc123';
    const record = verificationRecord(token);
    expect(
      txtRecordsContain([['v=spf1 -all'], [record.slice(0, 10), record.slice(10)]], token),
    ).toBe(true);
    expect(txtRecordsContain([[` ${record} `]], token)).toBe(true);
    expect(txtRecordsContain([[`${record}x`]], token)).toBe(false);
    expect(txtRecordsContain([['whatsapp-communication-engine-verification=other']], token)).toBe(false);
    expect(txtRecordsContain([], token)).toBe(false);
  });
});
