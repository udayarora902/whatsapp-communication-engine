'use client';

import { useQuery } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Pagination } from '@/components/ui/pagination';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { useDebounced } from '@/hooks/use-debounced';
import { useUrlState } from '@/hooks/use-url-state';
import { apiFetch } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { formatNumber, formatRelative } from '@/lib/utils';
import { contactKeys, toQuery } from '../api';
import { Forbidden } from '../shared';
import type { Paginated } from '../types';
import type { RuleGroup } from './rule-model';

export interface Segment {
  id: string;
  name: string;
  description: string | null;
  rules: RuleGroup;
  isDynamic: boolean;
  cachedCount: number | null;
  countedAt: string | null;
  updatedAt: string;
  count?: number;
}

const PAGE_SIZE = 25;

export function SegmentsPage() {
  const { can } = useAuth();
  const url = useUrlState();
  const [search, setSearch] = useState(url.get('q'));
  const term = useDebounced(search.trim(), 350);
  const urlTerm = url.get('q');
  const setUrl = url.set;
  useEffect(() => {
    if (term !== urlTerm) setUrl({ q: term });
  }, [term, urlTerm, setUrl]);
  const page = Math.max(1, Number(url.get('page', '1')) || 1);
  const query = toQuery({ search: urlTerm, page, pageSize: PAGE_SIZE });
  const segments = useQuery({
    queryKey: [...contactKeys.segments, 'list', query],
    queryFn: () => apiFetch<Paginated<Segment>>(`/segments?${query}`),
    enabled: can('contacts:read'),
    placeholderData: (prev) => prev,
  });

  if (!can('contacts:read')) return <Forbidden what="segments" />;
  const items = segments.data?.items ?? [];

  return (
    <div className="flex min-h-full flex-col">
      <PageHeader
        title="Segments"
        description="Saved audiences built from rules. They update as contacts change, so a campaign always reaches who matches today."
        actions={
          <>
            <Link href="/contacts" className={buttonVariants({ variant: 'ghost' })}>
              Contacts
            </Link>
            {can('segments:manage') ? (
              <Link href="/contacts/segments/new" className={buttonVariants({ variant: 'primary' })}>
                <Plus /> New segment
              </Link>
            ) : null}
          </>
        }
      />
      <div className="border-b border-rule px-4 py-3 lg:px-6">
        <Input type="search" aria-label="Search segments" placeholder="Search segments" value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-sm" />
      </div>
      <section className="flex-1 bg-sheet" aria-label="Segment list">
        {segments.isPending ? (
          <SkeletonRows />
        ) : segments.isError && !segments.data ? (
          <ErrorState error={segments.error} onRetry={() => segments.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState
            title={urlTerm ? 'No segments match' : 'No segments yet'}
            body={urlTerm ? 'Try another name.' : 'Build one from tags, consent, orders or how people engaged with earlier campaigns, then send campaigns to it.'}
            action={
              !urlTerm && can('segments:manage') ? (
                <Link href="/contacts/segments/new" className={buttonVariants({ variant: 'primary' })}>
                  Build a segment
                </Link>
              ) : undefined
            }
          />
        ) : (
          <>
            <Table className="table-fixed">
              <THead>
                <tr>
                  <Th>Name</Th>
                  <Th className="w-32 text-right">Contacts</Th>
                  <Th className="hidden w-36 text-right sm:table-cell">Updated</Th>
                </tr>
              </THead>
              <TBody>
                {items.map((s) => (
                  <Tr key={s.id}>
                    <Td className="min-w-0">
                      <Link href={`/contacts/segments/${s.id}`} className="run-in block truncate hover:text-spot hover:underline">
                        {s.name}
                      </Link>
                      {s.description ? <span className="block truncate text-2xs text-ink-muted">{s.description}</span> : null}
                    </Td>
                    <Td className="text-right tabular-nums">{s.cachedCount === null ? <span className="text-ink-muted">not counted</span> : formatNumber(s.cachedCount)}</Td>
                    <Td className="hidden text-right tabular-nums text-ink-soft sm:table-cell">{formatRelative(s.updatedAt)}</Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
            <Pagination page={page} pageSize={PAGE_SIZE} total={segments.data?.total ?? 0} onPage={(p) => url.set({ page: p }, { resetPage: false })} />
          </>
        )}
      </section>
    </div>
  );
}
