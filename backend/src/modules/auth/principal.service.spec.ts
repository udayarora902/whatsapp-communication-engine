import { readRequireMfa } from './principal.service';

describe('readRequireMfa', () => {
  it('is true only for an explicit boolean true under security', () => {
    expect(readRequireMfa({ security: { requireMfa: true } })).toBe(true);
    expect(readRequireMfa({ security: { requireMfa: 'true' } })).toBe(false);
    expect(readRequireMfa({ security: { requireMfa: false } })).toBe(false);
  });

  it('tolerates missing or malformed settings', () => {
    expect(readRequireMfa(null)).toBe(false);
    expect(readRequireMfa(undefined)).toBe(false);
    expect(readRequireMfa({})).toBe(false);
    expect(readRequireMfa([])).toBe(false);
    expect(readRequireMfa({ security: [] })).toBe(false);
    expect(readRequireMfa('requireMfa')).toBe(false);
  });
});
