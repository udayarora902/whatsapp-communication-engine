'use client';

import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { StatusBadge } from '@/components/ui/badge';
import { BoxedListing } from '@/components/ui/boxed-listing';
import { ErrorState, Skeleton } from '@/components/ui/states';
import { apiFetch } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { formatDateTime, formatNumber } from '@/lib/utils';
import { Forbidden } from '@/features/contacts/shared';
import { campaignKeys, useCampaign } from '../api';
import { LIVE, NOT_SENT, type CampaignStatsResponse } from '../types';
import { AbResults } from './ab-results';
import { LifecycleActions } from './lifecycle-actions';
import { RecipientsTable } from './recipients-table';
import { RetargetPanel } from './retarget-panel';
import { StatsFunnel } from './stats-funnel';

export function CampaignDetailPage({ id }: { id: string }) {
  const { can } = useAuth();
  const campaign = useCampaign(id, { poll: true });
  const status = campaign.data?.status;
  const live = !!status && LIVE.includes(status);
  const stats = useQuery({
    queryKey: [...campaignKeys.stats(id), status],
    queryFn: () => apiFetch<CampaignStatsResponse>(`/campaigns/${id}/stats`),
    enabled: !!status && !NOT_SENT.slice(0, 3).includes(status),
    refetchInterval: live ? 4000 : false,
  });

  if (!can('campaigns:read')) return <Forbidden what="campaigns" />;
  if (campaign.isPending) {
    return (
      <div className="grid gap-3 p-6">
        <Skeleton className="h-7 w-72" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }
  if (campaign.isError) return <ErrorState error={campaign.error} onRetry={() => campaign.refetch()} />;

  const c = campaign.data;
  const s = stats.data?.stats ?? c.stats ?? {};
  const audience = c.audience ?? {};
  const audienceText = audience.segmentId ? 'A segment' : audience.tagIds?.length ? `${audience.tagIds.length} ${audience.tagIds.length === 1 ? 'tag' : 'tags'}` : audience.contactIds?.length ? `${formatNumber(audience.contactIds.length)} chosen contacts` : audience.rules ? 'Engagement with an earlier campaign' : 'Not set';
  const meta: Array<[string, string]> = [
    ['Number', c.channel?.name ?? ''],
    ['Template', c.template ? `${c.template.name} (${c.template.language})` : c.abTest?.enabled ? 'Per variant' : 'None'],
    ['Audience', audienceText],
    ['Schedule', c.scheduledAt ? `${formatDateTime(c.scheduledAt)}${c.timezone ? `, ${c.timezone}` : ''}` : 'Sends on start'],
    ['Started', c.startedAt ? formatDateTime(c.startedAt) : 'Not yet'],
    ['Finished', c.completedAt ? formatDateTime(c.completedAt) : live ? 'Sending now' : 'Not yet'],
  ];
  const sentAny = !NOT_SENT.includes(c.status);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)]">
      <header className="grid grid-cols-[minmax(0,1fr)] gap-3 border-b border-rule px-4 pb-4 pt-5 lg:px-6">
        <Link href="/campaigns" className="inline-flex w-fit items-center gap-1 text-sm text-ink-soft hover:text-ink">
          <ArrowLeft className="size-4" aria-hidden /> Campaigns
        </Link>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-3">
            <h1 className="min-w-0 truncate text-2xl font-semibold tracking-tight" title={c.name}>
              {c.name}
            </h1>
            <span data-testid="campaign-status">
              <StatusBadge status={c.status} />
            </span>
            {live ? <span className="text-2xs text-ink-muted">Updating every few seconds</span> : null}
          </div>
          <LifecycleActions campaign={c} />
        </div>
        <dl className="grid grid-cols-[repeat(2,minmax(0,1fr))] gap-x-6 gap-y-1 text-sm sm:grid-cols-[repeat(3,minmax(0,1fr))] xl:grid-cols-[repeat(6,minmax(0,1fr))]">
          {meta.map(([label, value]) => (
            <div key={label} className="grid min-w-0">
              <dt className="label-caps">{label}</dt>
              <dd className="truncate" title={value}>
                {value}
              </dd>
            </div>
          ))}
        </dl>
      </header>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-8 px-4 py-5 lg:px-6">
        {c.status === 'FAILED' ? (
          <BoxedListing heading="This campaign failed">
            It stopped before reaching everyone: {formatNumber(s.failed)} sends failed. Filter the recipients below by Failed to see the reason for each.
          </BoxedListing>
        ) : null}
        {c.status === 'PENDING_APPROVAL' && can('campaigns:approve') ? (
          <BoxedListing tone="warning" heading="Waiting for your approval">
            Review the template and audience, then approve or send it back.
          </BoxedListing>
        ) : null}
        {sentAny || stats.data ? <StatsFunnel stats={s} total={stats.data?.totalRecipients ?? c.totalRecipients} /> : <p className="text-sm text-ink-soft">Results appear here once the campaign starts sending.</p>}
        {c.abTest?.enabled && sentAny ? <AbResults campaignId={c.id} live={live} /> : null}
        <RecipientsTable campaignId={c.id} live={live} hasVariants={!!c.abTest?.enabled} />
        {sentAny && c.status !== 'QUEUING' ? <RetargetPanel campaign={c} /> : null}
      </div>
    </div>
  );
}
