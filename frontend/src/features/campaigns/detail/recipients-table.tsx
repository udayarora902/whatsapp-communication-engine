'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { StatusBadge } from '@/components/ui/badge';
import { Select } from '@/components/ui/input';
import { Pagination } from '@/components/ui/pagination';
import { ErrorState, SkeletonRows } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { useUrlState } from '@/hooks/use-url-state';
import { apiFetch } from '@/lib/api/client';
import { formatDateTime } from '@/lib/utils';
import { toQuery } from '@/features/contacts/api';
import type { Paginated } from '@/features/contacts/types';
import { campaignKeys } from '../api';
import type { Recipient } from '../types';

const STATUSES = ['PENDING', 'QUEUED', 'SENT', 'DELIVERED', 'READ', 'REPLIED', 'FAILED', 'SKIPPED'];
const PAGE_SIZE = 25;

function lastEvent(r: Recipient): string | null {
  return r.clickedAt ?? r.readAt ?? r.deliveredAt ?? r.sentAt;
}

export function RecipientsTable({ campaignId, live, hasVariants }: { campaignId: string; live: boolean; hasVariants: boolean }) {
  const url = useUrlState();
  const status = url.get('rstatus');
  const page = Math.max(1, Number(url.get('rpage', '1')) || 1);
  const query = toQuery({ status, page, pageSize: PAGE_SIZE });
  const recipients = useQuery({
    queryKey: campaignKeys.recipients(campaignId, query),
    queryFn: () => apiFetch<Paginated<Recipient>>(`/campaigns/${campaignId}/recipients?${query}`),
    placeholderData: (prev) => prev,
    refetchInterval: live ? 8000 : false,
  });
  const items = recipients.data?.items ?? [];

  return (
    <section aria-labelledby="recipients-head" className="grid gap-2">
      <div className="flex flex-wrap items-end justify-between gap-2 border-b border-rule-strong pb-1.5">
        <h2 id="recipients-head" className="run-in text-base uppercase tracking-wide">
          Recipients
        </h2>
        <Select aria-label="Filter recipients by status" className="w-auto" value={status} onChange={(e) => url.set({ rstatus: e.target.value, rpage: null }, { resetPage: false })}>
          <option value="">Every status</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {s.charAt(0) + s.slice(1).toLowerCase()}
            </option>
          ))}
        </Select>
      </div>
      {recipients.isPending ? (
        <SkeletonRows rows={5} />
      ) : recipients.isError && !recipients.data ? (
        <ErrorState error={recipients.error} onRetry={() => recipients.refetch()} />
      ) : items.length === 0 ? (
        <p className="py-6 text-center text-sm text-ink-muted">
          {status ? 'No recipients with this status.' : 'Recipients appear here once the campaign starts sending.'}
        </p>
      ) : (
        <>
          <Table className="table-fixed">
            <THead>
              <tr>
                <Th>Contact</Th>
                <Th className="hidden w-36 sm:table-cell">Phone</Th>
                {hasVariants ? <Th className="w-16">Variant</Th> : null}
                <Th className="w-28">Status</Th>
                <Th className="hidden w-44 text-right md:table-cell">Last update</Th>
              </tr>
            </THead>
            <TBody>
              {items.map((r) => {
                const name = r.contact?.fullName || r.contact?.firstName || r.phoneE164;
                const at = lastEvent(r);
                return (
                  <Tr key={r.id}>
                    <Td className="min-w-0">
                      {r.contact ? (
                        <Link href={`/contacts/${r.contact.id}`} className="run-in block truncate hover:text-spot hover:underline" title={name}>
                          {name}
                        </Link>
                      ) : (
                        <span className="run-in block truncate">{name}</span>
                      )}
                      {r.errorMessage || r.skippedReason ? (
                        <span className="block truncate text-2xs text-critical" title={r.errorMessage ?? r.skippedReason ?? undefined}>
                          {r.errorMessage ?? r.skippedReason?.replace(/_/g, ' ')}
                        </span>
                      ) : null}
                    </Td>
                    <Td className="hidden truncate tabular-nums text-ink-soft sm:table-cell">{r.phoneE164}</Td>
                    {hasVariants ? <Td className="run-in">{r.variantKey ?? 'held'}</Td> : null}
                    <Td>
                      <StatusBadge status={r.status} />
                    </Td>
                    <Td className="hidden text-right tabular-nums text-ink-soft md:table-cell">{at ? formatDateTime(at) : ''}</Td>
                  </Tr>
                );
              })}
            </TBody>
          </Table>
          <Pagination page={page} pageSize={PAGE_SIZE} total={recipients.data?.total ?? 0} onPage={(p) => url.set({ rpage: p }, { resetPage: false })} />
        </>
      )}
    </section>
  );
}
