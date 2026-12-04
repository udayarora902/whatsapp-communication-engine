'use client';

import { Suspense } from 'react';
import { PageHeader } from '@/components/ui/page-header';
import { Skeleton } from '@/components/ui/states';
import { AiAndAutomation, CampaignFunnel, KeyFigures, MessagesChart } from '@/features/analytics/overview-sections';
import { RangeBar } from '@/features/analytics/range-bar';
import { AdReferrals, AgentsTable, CampaignsTable } from '@/features/analytics/report-tables';
import { ScheduledReports } from '@/features/analytics/scheduled-reports';
import { useAnalyticsRange } from '@/features/analytics/use-range';
import { NoAccess } from '@/features/channels/shared';
import { useAuth } from '@/lib/auth/auth-context';

function AnalyticsBody() {
  const { range, today, set } = useAnalyticsRange();
  return (
    <div className="mx-auto grid max-w-6xl grid-cols-[minmax(0,1fr)] gap-8 px-6 py-5">
      <RangeBar range={range} today={today} set={set} />
      <KeyFigures range={range} />
      <MessagesChart range={range} />
      <div className="grid gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <CampaignFunnel range={range} />
        <CampaignsTable range={range} />
      </div>
      <AdReferrals range={range} />
      <AgentsTable range={range} />
      <AiAndAutomation range={range} />
      <ScheduledReports />
    </div>
  );
}

export default function AnalyticsPage() {
  const { can } = useAuth();
  return (
    <div className="pb-10">
      <PageHeader title="Analytics" description="What was sent, what customers did with it and the revenue it brought in, for any period." />
      {can('analytics:read') ? (
        <Suspense fallback={<Skeleton className="m-6 h-64" />}>
          <AnalyticsBody />
        </Suspense>
      ) : (
        <NoAccess what="analytics" />
      )}
    </div>
  );
}
