import { Prisma } from '@prisma/client';

export interface NotificationPreferences {
  emailDisabledTypes: string[];
}

// Security notifications (MFA changes, suspicious logins) must always reach the inbox of the user.
export const UNMUTABLE_PREFIXES = ['security.'];

export function isUnmutableType(type: string): boolean {
  return UNMUTABLE_PREFIXES.some((prefix) => type.startsWith(prefix));
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function readPreferences(
  settings: Prisma.JsonValue | null | undefined,
  userId: string,
): NotificationPreferences {
  const all = asRecord(asRecord(settings).notificationPreferences);
  const mine = asRecord(all[userId]);
  const types = Array.isArray(mine.emailDisabledTypes)
    ? mine.emailDisabledTypes.filter((t): t is string => typeof t === 'string')
    : [];
  return { emailDisabledTypes: types };
}

// An entry matches the exact type, or every type under it when the entry ends with a period
// (billing. mutes billing.payment_failed and billing.usage_threshold).
export function isEmailDisabled(prefs: NotificationPreferences, type: string): boolean {
  if (isUnmutableType(type)) {
    return false;
  }
  return prefs.emailDisabledTypes.some((entry) =>
    entry.endsWith('.') ? type.startsWith(entry) : entry === type,
  );
}
