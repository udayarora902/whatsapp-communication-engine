import { Prisma } from '@prisma/client';
import { PERMISSIONS } from '../rbac/permissions.catalog';

export const DEFAULT_AGENCY_ACCESS_ROLE = 'admin';
export const AGENCY_ROLE_PREFIX = 'agency:';

// Permissions an agency member receives in a client organization: what their agency role grants,
// limited by the cap role the client chose, and never organization deletion. Members without
// agency:manage in the agency get nothing.
export function agencyPermissions(
  agencyRolePermissions: readonly string[],
  capRolePermissions: readonly string[],
): string[] {
  if (!agencyRolePermissions.includes(PERMISSIONS.AGENCY_MANAGE)) {
    return [];
  }
  const cap = new Set(capRolePermissions);
  return agencyRolePermissions.filter((p) => cap.has(p) && p !== PERMISSIONS.ORG_DELETE);
}

// settings.agency.accessRoleKey of the client organization, defaulting to admin.
export function readAgencyAccessRoleKey(settings: Prisma.JsonValue | null | undefined): string {
  if (settings && typeof settings === 'object' && !Array.isArray(settings)) {
    const agency = (settings as Record<string, unknown>).agency;
    if (agency && typeof agency === 'object' && !Array.isArray(agency)) {
      const key = (agency as Record<string, unknown>).accessRoleKey;
      if (typeof key === 'string' && /^[a-z0-9_]{2,40}$/.test(key)) {
        return key;
      }
    }
  }
  return DEFAULT_AGENCY_ACCESS_ROLE;
}

export function isAgencyRoleKey(roleKey: string | undefined): boolean {
  return Boolean(roleKey?.startsWith(AGENCY_ROLE_PREFIX));
}
