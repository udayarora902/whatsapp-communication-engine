export interface SettingsLink {
  href: string;
  label: string;
  // Visible when the member holds every permission in `all` and at least one in `any`.
  all?: string[];
  any?: string[];
  agencyOnly?: boolean;
}

export interface SettingsGroup {
  heading: string;
  links: SettingsLink[];
}

// Mirrors the backend permission catalog so a link only appears when its API would answer.
// Channels, templates, flows, catalog and integrations are built by the messaging area.
export const SETTINGS_GROUPS: SettingsGroup[] = [
  {
    heading: 'You',
    links: [
      { href: '/settings/account', label: 'Account' },
      { href: '/settings/security', label: 'Security' },
      { href: '/settings/notifications', label: 'Notifications', all: ['org:read'] },
    ],
  },
  {
    heading: 'Workspace',
    links: [
      { href: '/settings/team', label: 'Team', all: ['members:read'] },
      { href: '/settings/roles', label: 'Roles', all: ['members:read'] },
      { href: '/settings/billing', label: 'Billing', all: ['billing:read'] },
      { href: '/settings/agency', label: 'Agency', all: ['agency:manage'], agencyOnly: true },
      { href: '/settings/sso', label: 'Single sign on', all: ['sso:manage'] },
      { href: '/settings/privacy', label: 'Data and privacy', any: ['org:security:manage', 'contacts:export'] },
      { href: '/settings/audit', label: 'Audit log', all: ['audit:read'] },
    ],
  },
  {
    heading: 'Messaging',
    links: [
      { href: '/settings/channels', label: 'Channels', all: ['channels:read'] },
      { href: '/settings/templates', label: 'Templates', all: ['templates:read'] },
      { href: '/settings/flows', label: 'Flows', all: ['templates:read'] },
      { href: '/settings/catalog', label: 'Catalog', all: ['catalog:read'] },
      { href: '/settings/integrations', label: 'Integrations', all: ['integrations:read'] },
    ],
  },
  {
    heading: 'Build',
    links: [{ href: '/settings/developers', label: 'Developers', any: ['api_keys:manage', 'webhooks:manage'] }],
  },
];

export function linkVisible(link: SettingsLink, can: (...p: string[]) => boolean, isAgency: boolean): boolean {
  if (link.agencyOnly && !isAgency) return false;
  if (link.all && !can(...link.all)) return false;
  if (link.any && !link.any.some((p) => can(p))) return false;
  return true;
}
