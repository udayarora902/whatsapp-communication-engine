import {
  BarChart3,
  Bot,
  Inbox,
  LayoutDashboard,
  Megaphone,
  Settings,
  Sprout,
  Users,
  Workflow,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  // Shown only when the member holds every listed permission.
  permissions: string[];
}

export const PRIMARY_NAV: NavItem[] = [
  { href: '/', label: 'Today', icon: LayoutDashboard, permissions: [] },
  { href: '/inbox', label: 'Inbox', icon: Inbox, permissions: ['inbox:read'] },
  { href: '/contacts', label: 'Contacts', icon: Users, permissions: ['contacts:read'] },
  { href: '/campaigns', label: 'Campaigns', icon: Megaphone, permissions: ['campaigns:read'] },
  { href: '/automations', label: 'Automations', icon: Workflow, permissions: ['automations:read'] },
  { href: '/ai-agents', label: 'AI agents', icon: Bot, permissions: ['ai_agents:read'] },
  { href: '/growth', label: 'Growth', icon: Sprout, permissions: ['growth:read'] },
  { href: '/analytics', label: 'Analytics', icon: BarChart3, permissions: ['analytics:read'] },
];

export const SETTINGS_NAV: NavItem = { href: '/settings', label: 'Settings', icon: Settings, permissions: ['org:read'] };

export function isActive(pathname: string, href: string): boolean {
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
}
