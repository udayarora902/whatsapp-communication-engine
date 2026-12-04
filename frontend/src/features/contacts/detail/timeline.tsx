'use client';

import { useInfiniteQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { StatusBadge } from '@/components/ui/badge';
import { LoadMore } from '@/components/ui/pagination';
import { ErrorState, SkeletonRows } from '@/components/ui/states';
import { apiFetch } from '@/lib/api/client';
import { formatDateTime } from '@/lib/utils';
import { contactKeys } from '../api';
import { OptInBadge, SectionHead } from '../shared';
import type { OptInStatus, TimelineItem, TimelinePage } from '../types';

const LABELS: Record<TimelineItem['type'], string> = {
  message: 'Message',
  note: 'Note',
  consent: 'Consent',
  campaign_recipient: 'Campaign',
  tag_assigned: 'Tagged',
};

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function Entry({ item }: { item: TimelineItem }) {
  const d = item.data;
  switch (item.type) {
    case 'message':
      return (
        <>
          <span className="text-ink-soft">{d.direction === 'INBOUND' ? 'Received' : 'Sent'}</span>{' '}
          <span className="break-words">{str(d.preview) || `${str(d.messageType).toLowerCase()} message`}</span>
        </>
      );
    case 'note':
      return <span className="whitespace-pre-wrap break-words">{str(d.body)}</span>;
    case 'consent':
      return (
        <>
          <OptInBadge status={(str(d.status) || 'UNKNOWN') as OptInStatus} /> <span className="text-ink-soft">via {str(d.source).replace(/_/g, ' ')}</span>
        </>
      );
    case 'campaign_recipient':
      return (
        <>
          <Link href={`/campaigns/${str(d.campaignId)}`} className="font-medium hover:text-spot hover:underline">
            {str(d.campaignName) || 'Campaign'}
          </Link>{' '}
          <StatusBadge status={str(d.status)} />
          {d.skippedReason ? <span className="text-ink-muted"> {str(d.skippedReason)}</span> : null}
        </>
      );
    case 'tag_assigned':
      return <span>Tagged {str(d.tagName)}</span>;
  }
}

export function Timeline({ contactId }: { contactId: string }) {
  const timeline = useInfiniteQuery({
    queryKey: contactKeys.timeline(contactId),
    queryFn: ({ pageParam }) =>
      apiFetch<TimelinePage>(`/contacts/${contactId}/timeline?limit=30${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const items = timeline.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <section aria-labelledby="activity-head" className="grid gap-2">
      <SectionHead id="activity-head" title="Activity" />
      {timeline.isPending ? (
        <SkeletonRows rows={4} />
      ) : timeline.isError && items.length === 0 ? (
        <ErrorState error={timeline.error} onRetry={() => timeline.refetch()} />
      ) : items.length === 0 ? (
        <p className="text-sm text-ink-muted">Nothing has happened with this contact yet. Messages, campaigns, notes and consent changes appear here.</p>
      ) : (
        <>
          <ol className="divide-y divide-rule">
            {items.map((item) => (
              <li key={`${item.type}:${item.id}`} className="grid grid-cols-[5.5rem_1fr] gap-x-3 gap-y-0.5 py-2 text-sm sm:grid-cols-[5.5rem_1fr_auto]">
                <span className="label-caps pt-0.5">{LABELS[item.type]}</span>
                <div className="min-w-0">
                  <Entry item={item} />
                </div>
                <time className="col-start-2 text-2xs tabular-nums text-ink-muted sm:col-start-3 sm:text-right" dateTime={item.occurredAt}>
                  {formatDateTime(item.occurredAt)}
                </time>
              </li>
            ))}
          </ol>
          <LoadMore hasMore={!!timeline.hasNextPage} loading={timeline.isFetchingNextPage} onLoad={() => timeline.fetchNextPage()} />
        </>
      )}
    </section>
  );
}
