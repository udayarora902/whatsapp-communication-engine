import { ALL_PERMISSIONS, PERMISSIONS } from '../rbac/permissions.catalog';
import { findSystemRole } from '../rbac/system-roles';
import { agencyPermissions, isAgencyRoleKey, readAgencyAccessRoleKey } from './agency-permissions';

const role = (key: string) => findSystemRole(key)?.permissions ?? [];

describe('agencyPermissions', () => {
  it('intersects the agency role with the client cap and never grants org:delete', () => {
    const result = agencyPermissions(ALL_PERMISSIONS, ALL_PERMISSIONS);
    expect(result).not.toContain(PERMISSIONS.ORG_DELETE);
    expect(result).toContain(PERMISSIONS.MEMBERS_MANAGE);
    expect(agencyPermissions(role('owner'), role('admin'))).toEqual(role('admin'));
  });

  it('is limited by a narrower cap role', () => {
    const result = agencyPermissions(role('admin'), role('read_only'));
    expect(result).toEqual(role('read_only'));
    expect(result).not.toContain(PERMISSIONS.CONTACTS_WRITE);
  });

  it('is limited by a narrower agency role', () => {
    const agencyRole = [PERMISSIONS.AGENCY_MANAGE, PERMISSIONS.CONTACTS_READ];
    expect(agencyPermissions(agencyRole, role('admin'))).toEqual(agencyRole);
  });

  it('grants nothing without agency:manage in the agency', () => {
    expect(agencyPermissions(role('marketing_manager'), role('admin'))).toEqual([]);
  });
});

describe('readAgencyAccessRoleKey', () => {
  it('defaults to admin and accepts a well formed key', () => {
    expect(readAgencyAccessRoleKey(null)).toBe('admin');
    expect(readAgencyAccessRoleKey({ agency: {} })).toBe('admin');
    expect(readAgencyAccessRoleKey({ agency: { accessRoleKey: 'Bad Key!' } })).toBe('admin');
    expect(readAgencyAccessRoleKey({ agency: { accessRoleKey: 'read_only' } })).toBe('read_only');
  });

  it('recognizes agency role keys', () => {
    expect(isAgencyRoleKey('agency:admin')).toBe(true);
    expect(isAgencyRoleKey('admin')).toBe(false);
    expect(isAgencyRoleKey(undefined)).toBe(false);
  });
});
