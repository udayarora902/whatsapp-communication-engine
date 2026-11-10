import { evaluateFailure, isLocked, retryAfterSeconds } from './lockout.policy';

describe('lockout policy', () => {
  const settings = { maxFailedLogins: 5, lockoutMinutes: 15 };
  const now = new Date('2026-01-01T00:00:00Z');

  it('counts failures below the threshold without locking', () => {
    expect(evaluateFailure(1, settings, now)).toEqual({
      failedLoginCount: 1,
      lockedUntil: null,
      locked: false,
    });
    expect(evaluateFailure(4, settings, now).locked).toBe(false);
  });

  it('locks on the threshold and resets the counter', () => {
    const outcome = evaluateFailure(5, settings, now);
    expect(outcome.locked).toBe(true);
    expect(outcome.failedLoginCount).toBe(0);
    expect(outcome.lockedUntil?.toISOString()).toBe('2026-01-01T00:15:00.000Z');
  });

  it('locks when a race pushed the counter past the threshold', () => {
    expect(evaluateFailure(7, settings, now).locked).toBe(true);
  });

  it('treats nonsensical settings as the strictest sane values', () => {
    const outcome = evaluateFailure(1, { maxFailedLogins: 0, lockoutMinutes: 0 }, now);
    expect(outcome.locked).toBe(true);
    expect(outcome.lockedUntil?.getTime()).toBe(now.getTime() + 60000);
  });

  it('reports lock state and retry delay', () => {
    const until = new Date(now.getTime() + 90500);
    expect(isLocked(until, now)).toBe(true);
    expect(isLocked(new Date(now.getTime() - 1), now)).toBe(false);
    expect(isLocked(null, now)).toBe(false);
    expect(retryAfterSeconds(until, now)).toBe(91);
    expect(retryAfterSeconds(now, now)).toBe(1);
  });
});
