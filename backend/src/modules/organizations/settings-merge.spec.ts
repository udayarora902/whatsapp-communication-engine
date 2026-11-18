import { assertPlatformKeysUnchanged, mergeSettings, readEvolutionEnabled } from './settings-merge';

describe('mergeSettings', () => {
  it('merges nested objects and keeps sections that were not sent', () => {
    const current = {
      channels: { evolutionEnabled: true, other: 1 },
      security: { requireMfa: true },
    };
    const merged = mergeSettings(current, {
      security: { requireMfa: false },
      agency: { accessRoleKey: 'admin' },
    });
    expect(merged).toEqual({
      channels: { evolutionEnabled: true, other: 1 },
      security: { requireMfa: false },
      agency: { accessRoleKey: 'admin' },
    });
    expect(current.security.requireMfa).toBe(true);
  });

  it('replaces arrays, primitives and null, and tolerates malformed stored settings', () => {
    expect(mergeSettings({ a: [1, 2], b: { c: 1 } }, { a: [3], b: null })).toEqual({
      a: [3],
      b: null,
    });
    expect(mergeSettings('broken', { a: 1 })).toEqual({ a: 1 });
    expect(mergeSettings(null, { a: { b: 1 } })).toEqual({ a: { b: 1 } });
  });
});

describe('assertPlatformKeysUnchanged', () => {
  const current = { channels: { evolutionEnabled: false } };

  it('refuses tenants changing channels.evolutionEnabled', () => {
    const merged = mergeSettings(current, { channels: { evolutionEnabled: true } });
    expect(() => assertPlatformKeysUnchanged(current, merged, false)).toThrow(
      /platform administrators/,
    );
    expect(() =>
      assertPlatformKeysUnchanged(
        {},
        mergeSettings({}, { channels: { evolutionEnabled: true } }),
        false,
      ),
    ).toThrow();
  });

  it('allows unchanged values, unrelated updates and platform administrators', () => {
    expect(() =>
      assertPlatformKeysUnchanged(
        current,
        mergeSettings(current, { channels: { evolutionEnabled: false } }),
        false,
      ),
    ).not.toThrow();
    expect(() =>
      assertPlatformKeysUnchanged(current, mergeSettings(current, { x: 1 }), false),
    ).not.toThrow();
    const merged = mergeSettings(current, { channels: { evolutionEnabled: true } });
    expect(() => assertPlatformKeysUnchanged(current, merged, true)).not.toThrow();
    expect(readEvolutionEnabled(merged)).toBe(true);
  });
});
