'use client';

import { Dialog as D } from 'radix-ui';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { Skeleton } from '@/components/ui/states';
import { useAuth } from '@/lib/auth/auth-context';
import { AppRail } from './app-rail';
import { TopBar } from './top-bar';

export function AppShell({ children }: { children: ReactNode }) {
  const { status, me } = useAuth();
  const router = useRouter();
  const [navOpen, setNavOpen] = useState(false);

  useEffect(() => {
    if (status === 'signed-out') {
      const next = window.location.pathname + window.location.search;
      router.replace(`/login?expired=1&next=${encodeURIComponent(next)}`);
    }
  }, [status, router]);

  useEffect(() => {
    if (status === 'signed-in' && me && me.organizations.length === 0) router.replace('/onboarding');
  }, [status, me, router]);

  if (status !== 'signed-in') {
    return (
      <div className="grid h-dvh grid-cols-[15rem_1fr]" role="status" aria-label="Loading workspace">
        <div className="bg-rail" />
        <div className="grid content-start gap-3 p-6">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-4 w-80" />
          <Skeleton className="h-40 w-full" />
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-dvh overflow-hidden">
      <aside className="hidden w-60 shrink-0 lg:block">
        <AppRail />
      </aside>
      <D.Root open={navOpen} onOpenChange={setNavOpen}>
        <D.Portal>
          <D.Overlay className="fixed inset-0 z-40 bg-ink/40 lg:hidden" />
          <D.Content className="fixed inset-y-0 left-0 z-50 w-64 lg:hidden" aria-describedby={undefined}>
            <D.Title className="sr-only">Navigation</D.Title>
            <AppRail onNavigate={() => setNavOpen(false)} />
          </D.Content>
        </D.Portal>
      </D.Root>
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar onOpenNav={() => setNavOpen(true)} />
        <main id="main" className="min-h-0 flex-1 overflow-y-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
