'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';
import { useAuth } from '@/lib/auth/auth-context';
import { cn } from '@/lib/utils';
import { SETTINGS_GROUPS, linkVisible } from './nav';
import { useOrganization } from './shared/use-organization';

// Secondary navigation: a column of grouped links on wide screens, a scrolling strip on phones.
export function SettingsNav() {
  const pathname = usePathname();
  const strip = useRef<HTMLDivElement>(null);
  const { can } = useAuth();
  const org = useOrganization();
  const isAgency = org.data?.kind === 'AGENCY';
  const groups = SETTINGS_GROUPS.map((g) => ({ ...g, links: g.links.filter((l) => linkVisible(l, can, isAgency)) })).filter(
    (g) => g.links.length > 0,
  );
  // On phones the links scroll sideways; keep the current section in view after navigating.
  // Only the strip scrolls, so the page itself never jumps.
  useEffect(() => {
    const el = strip.current;
    const active = el?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!el || !active || el.scrollWidth <= el.clientWidth) return;
    const offset = active.getBoundingClientRect().left - el.getBoundingClientRect().left + el.scrollLeft;
    el.scrollLeft = offset - el.clientWidth / 2 + active.offsetWidth / 2;
  }, [pathname, groups.length]);
  return (
    <nav
      aria-label="Settings"
      className="shrink-0 border-b border-rule bg-sheet lg:sticky lg:top-0 lg:h-full lg:w-56 lg:overflow-y-auto lg:border-b-0 lg:border-r"
    >
      <div ref={strip} className="flex gap-1 overflow-x-auto px-3 py-2 lg:grid lg:gap-4 lg:overflow-visible lg:px-3 lg:py-5">
        {groups.map((group) => (
          <div key={group.heading} className="flex shrink-0 gap-1 lg:grid lg:gap-0.5">
            <p className="label-caps hidden px-2 pb-1 lg:block">{group.heading}</p>
            {group.links.map((link) => {
              const active = pathname === link.href || pathname.startsWith(`${link.href}/`);
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'flex h-8 shrink-0 items-center whitespace-nowrap rounded-control px-2 text-sm transition-colors duration-150',
                    active ? 'bg-spot-tint font-semibold text-spot-strong' : 'text-ink-soft hover:bg-paper-sunk hover:text-ink',
                  )}
                >
                  {link.label}
                </Link>
              );
            })}
          </div>
        ))}
      </div>
    </nav>
  );
}
