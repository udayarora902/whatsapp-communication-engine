import { isIpAllowed } from '../api-keys/ip-allowlist';
import { platformAdminAllowlist } from './platform-admin-gate.service';

describe('platformAdminAllowlist', () => {
  it('parses a comma separated list and ignores blanks', () => {
    expect(platformAdminAllowlist(' 10.0.0.0/8, ,2001:db8::/32 ')).toEqual([
      '10.0.0.0/8',
      '2001:db8::/32',
    ]);
    expect(platformAdminAllowlist(undefined)).toEqual([]);
  });

  it('matches IPv4 mapped client addresses and fails closed on invalid entries', () => {
    const list = platformAdminAllowlist('127.0.0.1,10.0.0.0/8');
    expect(isIpAllowed('::ffff:127.0.0.1', list)).toBe(true);
    expect(isIpAllowed('10.20.30.40', list)).toBe(true);
    expect(isIpAllowed('192.168.1.1', list)).toBe(false);
    expect(isIpAllowed('127.0.0.1', platformAdminAllowlist('not-an-ip'))).toBe(false);
    expect(isIpAllowed(undefined, list)).toBe(false);
  });
});
