'use client';

import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { BoxedListing } from '@/components/ui/boxed-listing';
import { buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Pagination } from '@/components/ui/pagination';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/states';
import { useDebounced } from '@/hooks/use-debounced';
import { useUrlState } from '@/hooks/use-url-state';
import { apiFetch } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { cn } from '@/lib/utils';
import { toQuery } from '@/features/contacts/api';
import { Forbidden } from '@/features/contacts/shared';
import type { Paginated } from '@/features/contacts/types';
import { campaignKeys } from '../api';
import type { Campaign, CampaignStatus } from '../types';
import { CampaignsTable } from './campaigns-table';

const PAGE_SIZE = 25;
const FILTERS: Array<[CampaignStatus | '', string]> = [
  ['', 'All'],
  ['DRAFT', 'Drafts'],
  ['PENDING_APPROVAL', 'Awaiting approval'],
  ['SCHEDULED', 'Scheduled'],
  ['RUNNING', 'Running'],
  ['PAUSED', 'Paused'],
  ['COMPLETED', 'Completed'],
  ['FAILED', 'Failed'],
  ['CANCELLED', 'Cancelled'],
];

export function CampaignsPage() {
  const { can } = useAuth();
  const url = useUrlState();
  const [search, setSearch] = useState(url.get('q'));
  const term = useDebounced(search.trim(), 350);
  const urlTerm = url.get('q');
  const setUrl = url.set;
  useEffect(() => {
    if (term !== urlTerm) setUrl({ q: term });
  }, [term, urlTerm, setUrl]);

  const status = url.get('status');
  const page = Math.max(1, Number(url.get('page', '1')) || 1);
  const query = toQuery({ status, search: urlTerm, page, pageSize: PAGE_SIZE });
  const enabled = can('campaigns:read');
  const campaigns = useQuery({
    queryKey: campaignKeys.list(query),
    queryFn: ({ signal }) => apiFetch<Paginated<Campaign>>(`/campaigns?${query}`, { signal }),
    enabled,
    placeholderData: (prev) => prev,
    // Running rows update their counts in place while the list is open.
    refetchInterval: (q) => (q.state.data?.items.some((c) => c.status === 'RUNNING' || c.status === 'QUEUING') ? 10_000 : false),
  });
  const failed = useQuery({
    queryKey: campaignKeys.list('status=FAILED&pageSize=5'),
    queryFn: () => apiFetch<Paginated<Campaign>>('/campaigns?status=FAILED&pageSize=5'),
    enabled: enabled && status !== 'FAILED',
  });

  if (!enabled) return <Forbidden what="campaigns" />;
  const items = campaigns.data?.items ?? [];
  const failedItems = failed.data?.items ?? [];

  return (
    <div className="flex min-h-full flex-col">
      <PageHeader
        title="Campaigns"
        description="Broadcasts to an audience with an approved template, and what each one earned."
        actions={
          can('campaigns:write') ? (
            <Link href="/campaigns/new" className={buttonVariants({ variant: 'primary' })}>
              <Plus /> New campaign
            </Link>
          ) : null
        }
      />
      {failedItems.length > 0 ? (
        <div className="px-4 pt-4 lg:px-6">
          <BoxedListing
            heading={failedItems.length === 1 ? 'Campaign failed' : `${failed.data?.total ?? failedItems.length} campaigns failed`}
            action={
              <Link href="/campaigns?status=FAILED" className="text-sm font-medium text-critical underline">
                Review
              </Link>
            }
          >
            <ul className="flex flex-wrap gap-x-4 gap-y-1">
              {failedItems.map((c) => (
                <li key={c.id} className="min-w-0">
                  <Link href={`/campaigns/${c.id}`} className="font-medium underline-offset-2 hover:underline">
                    {c.name}
                  </Link>
                </li>
              ))}
            </ul>
          </BoxedListing>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-3 border-b border-rule px-4 py-3 lg:px-6">
        <nav aria-label="Filter by status" className="-mx-1 flex max-w-full gap-0.5 overflow-x-auto">
          {FILTERS.map(([value, label]) => (
            <button
              key={label}
              type="button"
              aria-pressed={status === value}
              onClick={() => url.set({ status: value })}
              className={cn(
                'h-7 shrink-0 rounded-control px-2.5 text-sm transition-colors duration-150',
                status === value ? 'bg-ink text-sheet' : 'text-ink-soft hover:bg-paper-sunk hover:text-ink',
              )}
            >
              {label}
            </button>
          ))}
        </nav>
        <Input type="search" aria-label="Search campaigns" placeholder="Search by name" value={search} onChange={(e) => setSearch(e.target.value)} className="ml-auto w-full sm:w-64" />
      </div>
      <section aria-label="Campaign list" className="flex-1 bg-sheet">
        {campaigns.isPending ? (
          <SkeletonRows rows={8} />
        ) : campaigns.isError && !campaigns.data ? (
          <ErrorState error={campaigns.error} onRetry={() => campaigns.refetch()} />
        ) : items.length === 0 ? (
          status || urlTerm ? (
            <EmptyState title="No campaigns match" body="Nothing matches this filter. Pick another status or clear the search." />
          ) : (
            <EmptyState
              title="No campaigns yet"
              body="A campaign sends an approved template to a segment, a set of tags or chosen contacts, then reports reads, clicks and revenue."
              action={
                can('campaigns:write') ? (
                  <Link href="/campaigns/new" className={buttonVariants({ variant: 'primary' })}>
                    Create your first campaign
                  </Link>
                ) : undefined
              }
            />
          )
        ) : (
          <>
            <CampaignsTable items={items} />
            <Pagination page={page} pageSize={PAGE_SIZE} total={campaigns.data?.total ?? 0} onPage={(p) => url.set({ page: p }, { resetPage: false })} />
          </>
        )}
      </section>
    </div>
  );
}
