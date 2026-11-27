'use client';

import Link from 'next/link';
import { buttonVariants } from '@/components/ui/button';
import { AttentionBoard } from '@/features/today/attention';
import { WeekSummary } from '@/features/today/week-summary';
import { useAuth } from '@/lib/auth/auth-context';

export default function TodayPage() {
  const { me, can } = useAuth();
  return (
    <div className="mx-auto grid max-w-6xl gap-6 px-6 py-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="grid gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">Today</h1>
          <p className="text-sm text-ink-soft">Signed in as {me?.fullName}. What needs you, then how the last seven days went.</p>
        </div>
        <div className="flex gap-2">
          {can('inbox:read') ? <Link href="/inbox" className={buttonVariants({ variant: 'secondary' })}>Open inbox</Link> : null}
          {can('campaigns:write') ? <Link href="/campaigns/new" className={buttonVariants({ variant: 'primary' })}>New campaign</Link> : null}
        </div>
      </header>
      <AttentionBoard />
      <section aria-labelledby="week" className="grid gap-3 lg:max-w-xl">
        <h2 id="week" className="run-in text-lg">Last seven days</h2>
        {can('analytics:read') ? <WeekSummary /> : <p className="text-sm text-ink-soft">Ask an admin for analytics access to see results here.</p>}
      </section>
    </div>
  );
}
