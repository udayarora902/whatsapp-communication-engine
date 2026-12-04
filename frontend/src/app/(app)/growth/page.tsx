'use client';

import { Suspense, useState } from 'react';
import { Select } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/states';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { NoAccess } from '@/features/channels/shared';
import { EntryLinks } from '@/features/growth/entry-links';
import { GrowthSummaryView, TrackedLinks } from '@/features/growth/growth-summary';
import { Widgets } from '@/features/growth/widgets';
import { useUrlState } from '@/hooks/use-url-state';
import { useAuth } from '@/lib/auth/auth-context';

const TABS = ['summary', 'links', 'widgets', 'tracked'] as const;
const PERIODS = ['7', '30', '90'];

function GrowthTabs() {
  const url = useUrlState();
  const tab = (TABS as readonly string[]).includes(url.get('tab')) ? url.get('tab') : 'summary';
  const days = PERIODS.includes(url.get('days')) ? url.get('days') : '30';
  // Anchored once per visit and rounded to the hour so the summary query key stays stable.
  const [now] = useState(() => Math.floor(Date.now() / 3_600_000) * 3_600_000);
  const from = new Date(now - Number(days) * 86_400_000).toISOString();
  return (
    <Tabs value={tab} onValueChange={(v) => url.set({ tab: v === 'summary' ? null : v })}>
      <TabsList className="overflow-x-auto">
        <TabsTrigger value="summary">Summary</TabsTrigger>
        <TabsTrigger value="links">Entry links</TabsTrigger>
        <TabsTrigger value="widgets">Website widgets</TabsTrigger>
        <TabsTrigger value="tracked">Tracked links</TabsTrigger>
      </TabsList>
      <div className="px-6 py-5">
        <TabsContent value="summary" className="grid gap-4">
          <div className="flex justify-end">
            <Select aria-label="Period" value={days} onChange={(e) => url.set({ days: e.target.value === '30' ? null : e.target.value })} className="w-40">
              {PERIODS.map((d) => <option key={d} value={d}>Last {d} days</option>)}
            </Select>
          </div>
          <GrowthSummaryView from={from} />
        </TabsContent>
        <TabsContent value="links"><EntryLinks /></TabsContent>
        <TabsContent value="widgets"><Widgets /></TabsContent>
        <TabsContent value="tracked"><TrackedLinks /></TabsContent>
      </div>
    </Tabs>
  );
}

export default function GrowthPage() {
  const { can } = useAuth();
  return (
    <div className="pb-10">
      <PageHeader title="Growth" description="Entry links, QR codes and website widgets that bring customers into WhatsApp, and how many chats each one starts." />
      {can('growth:read') ? (
        <Suspense fallback={<Skeleton className="m-6 h-64" />}>
          <GrowthTabs />
        </Suspense>
      ) : (
        <NoAccess what="growth" />
      )}
    </div>
  );
}
