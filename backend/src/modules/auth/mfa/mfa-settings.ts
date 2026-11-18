import { Prisma } from '@prisma/client';

// settings.security.requireMfa of an organization; only an explicit boolean true counts.
export function readRequireMfa(settings: Prisma.JsonValue | null | undefined): boolean {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    return false;
  }
  const security = (settings as Record<string, unknown>).security;
  if (!security || typeof security !== 'object' || Array.isArray(security)) {
    return false;
  }
  return (security as Record<string, unknown>).requireMfa === true;
}
