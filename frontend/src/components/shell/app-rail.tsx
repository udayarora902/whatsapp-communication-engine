'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/lib/auth/auth-context';
import { cn } from '@/lib/utils';
import { PRIMARY_NAV, SETTINGS_NAV, isActive, type NavItem } from './nav';

function RailLink({ item, pathname, onNavigate }: { item: NavItem; pathname: string; onNavigate?: () => void }) {
  const active = isActive(pathname, item.href);
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex h-9 items-center gap-2.5 rounded-control px-2.5 text-sm font-medium transition-colors duration-150',
        active ? 'bg-rail-hover text-sheet' : 'text-rail-text hover:bg-rail-hover hover:text-sheet',
      )}
    >
      <Icon className={cn('size-4 shrink-0', active ? 'text-[oklch(0.78_0.1_245)]' : '')} aria-hidden />
      {item.label}
    </Link>
  );
}

export function AppRail({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const { can } = useAuth();
  const items = PRIMARY_NAV.filter((item) => can(...item.permissions));
  return (
    <nav aria-label="Main" className="flex h-full flex-col bg-rail px-2.5 py-3">
      <Link href="/" onClick={onNavigate} className="mb-4 flex min-h-9 items-center px-2.5 text-sheet">
        <span className="run-in text-lg leading-tight tracking-tight">WhatsApp Communication Engine</span>
      </Link>
      <ul className="grid gap-0.5">
        {items.map((item) => (
          <li key={item.href}>
            <RailLink item={item} pathname={pathname} onNavigate={onNavigate} />
          </li>
        ))}
      </ul>
      <div className="mt-auto border-t border-rail-hover pt-2">
        {can(...SETTINGS_NAV.permissions) ? <RailLink item={SETTINGS_NAV} pathname={pathname} onNavigate={onNavigate} /> : null}
      </div>
    </nav>
  );
}
