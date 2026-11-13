import { ALL_PERMISSIONS, Permission, PERMISSION_GROUPS, PERMISSIONS } from './permissions.catalog';

export interface SystemRoleDefinition {
  key: string;
  name: string;
  description: string;
  permissions: Permission[];
}

const readOnly: Permission[] = [
  PERMISSIONS.ORG_READ,
  PERMISSIONS.MEMBERS_READ,
  PERMISSIONS.CHANNELS_READ,
  PERMISSIONS.TEMPLATES_READ,
  PERMISSIONS.CONTACTS_READ,
  PERMISSIONS.CAMPAIGNS_READ,
  PERMISSIONS.MESSAGES_READ,
  PERMISSIONS.INBOX_READ,
  PERMISSIONS.AUTOMATIONS_READ,
  PERMISSIONS.AI_AGENTS_READ,
  PERMISSIONS.INTEGRATIONS_READ,
  PERMISSIONS.ANALYTICS_READ,
  PERMISSIONS.GROWTH_READ,
  PERMISSIONS.CATALOG_READ,
];

const adminPermissions = ALL_PERMISSIONS.filter((p) => p !== PERMISSIONS.ORG_DELETE);

export const SYSTEM_ROLES: SystemRoleDefinition[] = [
  {
    key: 'owner',
    name: 'Organization Owner',
    description: 'Full control, including deletion, billing and security settings',
    permissions: ALL_PERMISSIONS,
  },
  {
    key: 'admin',
    name: 'Organization Admin',
    description: 'Full control except organization deletion',
    permissions: adminPermissions,
  },
  {
    key: 'marketing_manager',
    name: 'Marketing Manager',
    description: 'Contacts, segments, templates, campaigns, automations and analytics',
    permissions: [
      ...readOnly,
      ...PERMISSION_GROUPS.contacts,
      ...PERMISSION_GROUPS.campaigns,
      PERMISSIONS.TEMPLATES_MANAGE,
      ...PERMISSION_GROUPS.automations,
      PERMISSIONS.ANALYTICS_EXPORT,
      ...PERMISSION_GROUPS.growth,
      ...PERMISSION_GROUPS.commerce,
    ],
  },
  {
    key: 'campaign_manager',
    name: 'Campaign Manager',
    description: 'Create and run campaigns against existing audiences',
    permissions: [
      ...readOnly,
      PERMISSIONS.CAMPAIGNS_WRITE,
      PERMISSIONS.CAMPAIGNS_EXECUTE,
      PERMISSIONS.SEGMENTS_MANAGE,
    ],
  },
  {
    key: 'support_manager',
    name: 'Support Manager',
    description: 'Manage the shared inbox, teams, saved replies and AI agents',
    permissions: [
      ...readOnly,
      ...PERMISSION_GROUPS.inbox,
      ...PERMISSION_GROUPS.messaging,
      PERMISSIONS.CONTACTS_WRITE,
      ...PERMISSION_GROUPS.ai,
    ],
  },
  {
    key: 'support_agent',
    name: 'Support Agent',
    description: 'Handle assigned conversations and update customer records',
    permissions: [
      PERMISSIONS.ORG_READ,
      PERMISSIONS.INBOX_READ,
      PERMISSIONS.INBOX_WRITE,
      PERMISSIONS.MESSAGES_READ,
      PERMISSIONS.MESSAGES_SEND,
      PERMISSIONS.CONTACTS_READ,
      PERMISSIONS.CONTACTS_WRITE,
      PERMISSIONS.TEMPLATES_READ,
    ],
  },
  {
    key: 'analyst',
    name: 'Analyst',
    description: 'Read-only access plus report exports',
    permissions: [...readOnly, PERMISSIONS.ANALYTICS_EXPORT, PERMISSIONS.CONTACTS_EXPORT],
  },
  {
    key: 'developer',
    name: 'Developer',
    description: 'Integrations, webhooks, API keys and read access to most data',
    permissions: [
      ...readOnly,
      ...PERMISSION_GROUPS.integrations,
      PERMISSIONS.API_KEYS_MANAGE,
      PERMISSIONS.CHANNELS_MANAGE,
    ],
  },
  {
    key: 'read_only',
    name: 'Read-only user',
    description: 'View access to all non-sensitive data',
    permissions: readOnly,
  },
];

export function findSystemRole(key: string): SystemRoleDefinition | undefined {
  return SYSTEM_ROLES.find((r) => r.key === key);
}
