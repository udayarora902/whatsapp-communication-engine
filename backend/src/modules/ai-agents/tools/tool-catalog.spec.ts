import { PERMISSIONS } from '../../rbac/permissions.catalog';
import { isJsonSchemaLite } from './json-schema-lite';
import {
  TOOL_CATALOG,
  TOOL_KEYS,
  getCatalogEntry,
  hasRequiredPermissions,
  isToolKey,
  missingPermissions,
} from './tool-catalog';

describe('tool catalog', () => {
  it('declares a valid schema for every tool', () => {
    for (const key of TOOL_KEYS) {
      const entry = TOOL_CATALOG[key];
      expect(entry.key).toBe(key);
      expect(isJsonSchemaLite(entry.inputSchema)).toBe(true);
      expect(entry.description.length).toBeGreaterThan(10);
    }
  });

  it('never exposes billing, member, role, api key or security actions', () => {
    const forbidden = ['billing', 'member', 'role', 'api_key', 'apikey', 'security', 'invite'];
    for (const key of TOOL_KEYS) {
      for (const word of forbidden) {
        expect(key.includes(word)).toBe(false);
      }
      for (const permission of TOOL_CATALOG[key].requiredPermissions) {
        expect(permission.startsWith('billing')).toBe(false);
        expect(permission.startsWith('members')).toBe(false);
        expect(permission.startsWith('roles')).toBe(false);
        expect(permission.startsWith('api_keys')).toBe(false);
        expect(permission.startsWith('org:')).toBe(false);
      }
    }
  });

  it('checks that granted permissions cover the required ones', () => {
    const entry = TOOL_CATALOG.update_contact_attribute;
    expect(hasRequiredPermissions(entry, [PERMISSIONS.CONTACTS_WRITE])).toBe(true);
    expect(hasRequiredPermissions(entry, [PERMISSIONS.CONTACTS_READ])).toBe(false);
    expect(missingPermissions(entry, [])).toEqual([PERMISSIONS.CONTACTS_WRITE]);
    expect(hasRequiredPermissions(TOOL_CATALOG.search_knowledge, [])).toBe(true);
  });

  it('resolves keys', () => {
    expect(isToolKey('fetch_order')).toBe(true);
    expect(isToolKey('delete_member')).toBe(false);
    expect(getCatalogEntry('nope')).toBeUndefined();
    expect(getCatalogEntry('escalate_to_human')?.requiresConversation).toBe(true);
  });
});
