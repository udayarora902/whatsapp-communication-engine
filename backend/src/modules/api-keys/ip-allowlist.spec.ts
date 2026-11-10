import { ipMatches, isIpAllowed, isValidIpOrCidr, parseNetwork } from './ip-allowlist';

describe('IP allowlist matcher', () => {
  it.each([
    '127.0.0.1',
    '10.0.0.0/8',
    '0.0.0.0/0',
    '192.168.1.7/32',
    '::1',
    '::',
    '2001:db8::/32',
    'fe80::1%lo0',
    '::ffff:127.0.0.1',
    '2001:0db8:85a3:0000:0000:8a2e:0370:7334/128',
  ])('accepts %p', (rule) => {
    expect(isValidIpOrCidr(rule)).toBe(true);
  });

  it.each([
    '',
    'localhost',
    '256.0.0.1',
    '10.0.0.0/33',
    '10.0.0/8',
    '2001:db8::/129',
    '1:2:3:4:5:6:7:8:9',
    '1::2::3',
    '10.0.0.1/8/1',
    '10.0.0.1/-1',
  ])('rejects %p', (rule) => {
    expect(isValidIpOrCidr(rule)).toBe(false);
  });

  it('matches IPv4 addresses and networks', () => {
    expect(ipMatches('10.1.2.3', '10.0.0.0/8')).toBe(true);
    expect(ipMatches('11.1.2.3', '10.0.0.0/8')).toBe(false);
    expect(ipMatches('192.168.1.7', '192.168.1.7')).toBe(true);
    expect(ipMatches('192.168.1.8', '192.168.1.7/32')).toBe(false);
    expect(ipMatches('8.8.8.8', '0.0.0.0/0')).toBe(true);
  });

  it('normalises host bits in the rule', () => {
    expect(ipMatches('10.9.9.9', '10.1.2.3/8')).toBe(true);
  });

  it('matches IPv4-mapped IPv6 client addresses against IPv4 rules', () => {
    expect(ipMatches('::ffff:127.0.0.1', '127.0.0.1')).toBe(true);
    expect(ipMatches('::ffff:127.0.0.1', '127.0.0.0/8')).toBe(true);
    expect(ipMatches('127.0.0.1', '::ffff:127.0.0.1')).toBe(true);
    expect(ipMatches('::ffff:10.0.0.1', '127.0.0.0/8')).toBe(false);
  });

  it('matches IPv6 networks', () => {
    expect(ipMatches('2001:db8::1', '2001:db8::/32')).toBe(true);
    expect(ipMatches('2001:db9::1', '2001:db8::/32')).toBe(false);
    expect(ipMatches('::1', '::1')).toBe(true);
    expect(ipMatches('::1', '127.0.0.1')).toBe(false);
  });

  it('does not let an IPv4 /0 match native IPv6 addresses', () => {
    expect(ipMatches('2001:db8::1', '0.0.0.0/0')).toBe(false);
  });

  it('treats an empty list as unrestricted and a missing ip as denied', () => {
    expect(isIpAllowed('1.2.3.4', [])).toBe(true);
    expect(isIpAllowed(undefined, ['1.2.3.4'])).toBe(false);
    expect(isIpAllowed('1.2.3.4', ['10.0.0.0/8', '1.2.3.0/24'])).toBe(true);
    expect(isIpAllowed('garbage', ['0.0.0.0/0'])).toBe(false);
  });

  it('exposes prefix lengths in the mapped space', () => {
    expect(parseNetwork('10.0.0.0/8')?.prefix).toBe(104);
    expect(parseNetwork('2001:db8::/32')?.prefix).toBe(32);
  });
});
