export interface LockoutSettings {
  maxFailedLogins: number;
  lockoutMinutes: number;
}

export interface FailureOutcome {
  failedLoginCount: number;
  lockedUntil: Date | null;
  locked: boolean;
}

export function isLocked(lockedUntil: Date | null | undefined, now = new Date()): boolean {
  return Boolean(lockedUntil && lockedUntil.getTime() > now.getTime());
}

export function retryAfterSeconds(lockedUntil: Date, now = new Date()): number {
  return Math.max(1, Math.ceil((lockedUntil.getTime() - now.getTime()) / 1000));
}

// Decides the state after one more failed attempt. Reaching the threshold locks the account and
// resets the counter, so the next window starts fresh once the lock expires.
export function evaluateFailure(
  failedCountAfterIncrement: number,
  settings: LockoutSettings,
  now = new Date(),
): FailureOutcome {
  const max = Math.max(1, settings.maxFailedLogins);
  if (failedCountAfterIncrement >= max) {
    return {
      failedLoginCount: 0,
      lockedUntil: new Date(now.getTime() + Math.max(1, settings.lockoutMinutes) * 60000),
      locked: true,
    };
  }
  return { failedLoginCount: failedCountAfterIncrement, lockedUntil: null, locked: false };
}
