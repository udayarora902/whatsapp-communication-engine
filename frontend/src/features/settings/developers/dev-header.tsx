'use client';

import { ExternalLink } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { PageHeader } from '@/components/ui/page-header';
import { API_URL } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { cn } from '@/lib/utils';

const TABS = [
  { href: '/settings/developers', label: 'API keys', permission: 'api_keys:manage' },
  { href: '/settings/developers/webhooks', label: 'Webhooks', permission: 'webhooks:manage' },
];

export function DevelopersHeader() {
  const pathname = usePathname();
  const { can } = useAuth();
  return (
    <>
      <PageHeader
        title="Developers"
        description="Connect your own systems to WhatsApp Communication Engine over the REST API and webhooks."
        actions={
          <a href={`${API_URL}/docs`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-spot hover:underline">
            API reference <ExternalLink className="size-3.5" aria-hidden />
          </a>
        }
      />
      <nav aria-label="Developer sections" className="flex gap-4 border-b border-rule px-4 sm:px-6">
        {TABS.filter((t) => can(t.permission)).map((t) => {
          const active = pathname === t.href;
          return (
            <Link
              key={t.href}
              href={t.href}
              aria-current={active ? 'page' : undefined}
              className={cn(
                '-mb-px flex h-10 items-center border-b-2 text-sm font-medium transition-colors duration-150',
                active ? 'border-spot text-ink' : 'border-transparent text-ink-muted hover:text-ink',
              )}
            >
              {t.label}
            </Link>
          );
        })}
      </nav>
    </>
  );
}
