import { isEmailDisabled, readPreferences } from './notification-preferences';

describe('notification preferences', () => {
  it('reads the entry of one user and ignores malformed values', () => {
    const settings = {
      notificationPreferences: {
        u1: { emailDisabledTypes: ['billing.', 42, 'integration.error'] },
        u2: 'junk',
      },
    };
    expect(readPreferences(settings, 'u1')).toEqual({
      emailDisabledTypes: ['billing.', 'integration.error'],
    });
    expect(readPreferences(settings, 'u2')).toEqual({ emailDisabledTypes: [] });
    expect(readPreferences(null, 'u1')).toEqual({ emailDisabledTypes: [] });
  });

  it('matches exact types and prefixes but never security types', () => {
    const prefs = { emailDisabledTypes: ['billing.', 'integration.error', 'security.login'] };
    expect(isEmailDisabled(prefs, 'billing.payment_failed')).toBe(true);
    expect(isEmailDisabled(prefs, 'integration.error')).toBe(true);
    expect(isEmailDisabled(prefs, 'integration.errors')).toBe(false);
    expect(isEmailDisabled(prefs, 'security.login')).toBe(false);
  });
});
