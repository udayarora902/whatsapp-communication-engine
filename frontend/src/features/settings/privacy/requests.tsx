'use client';

import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/input';
import { Pagination } from '@/components/ui/pagination';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { API_URL, apiFetch, describeError } from '@/lib/api/client';
import { formatDateTime } from '@/lib/utils';
import type { Paginated } from '../team/api';
import { Section } from '../shared/section';

interface PrivacyRequest {
  id: string;
  type: 'EXPORT' | 'ERASURE' | string;
  status: 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED' | string;
  contactId: string | null;
  error: string | null;
  hasResult: boolean;
  createdAt: string;
  completedAt: string | null;
}

const PAGE_SIZE = 20;

export function PrivacyRequests() {
  const [page, setPage] = useState(1);
  const [type, setType] = useState('');
  const list = useQuery({
    queryKey: ['settings', 'privacy', page, type],
    queryFn: () => apiFetch<Paginated<PrivacyRequest>>(`/privacy/requests?page=${page}&pageSize=${PAGE_SIZE}${type ? `&type=${type}` : ''}`),
    placeholderData: keepPreviousData,
    refetchInterval: (q) => (q.state.data?.items.some((r) => r.status === 'PENDING' || r.status === 'PROCESSING') ? 5000 : false),
  });
  // Download links are short lived and signed, so one is fetched at the moment of the click.
  const download = useMutation({
    mutationFn: (id: string) => apiFetch<{ downloadUrl?: string }>(`/privacy/requests/${id}`),
    onSuccess: (r) => {
      if (r.downloadUrl) window.location.assign(r.downloadUrl.startsWith('/') ? `${API_URL}${r.downloadUrl}` : r.downloadUrl);
      else toast.error('The export file is no longer available. Request a new export from the contact.');
    },
    onError: (e) => toast.error(describeError(e)),
  });
  return (
    <Section
      id="privacy-requests"
      title="Privacy requests"
      description={
        <>
          Exports and erasures of a contact&apos;s personal data. Start one from the contact&apos;s profile in{' '}
          <Link href="/contacts" className="text-spot hover:underline">Contacts</Link>.
        </>
      }
      actions={
        <Select aria-label="Filter by type" className="w-40" value={type} onChange={(e) => { setType(e.target.value); setPage(1); }}>
          <option value="">All requests</option>
          <option value="EXPORT">Exports</option>
          <option value="ERASURE">Erasures</option>
        </Select>
      }
    >
      {list.isPending ? (
        <SkeletonRows rows={3} />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : list.data.items.length === 0 ? (
        <EmptyState title="No privacy requests" body="When a customer asks for their data or asks to be forgotten, start it from their contact profile. It is tracked here." />
      ) : (
        <>
          <Table aria-label="Privacy requests">
            <THead>
              <tr>
                <Th>Type</Th>
                <Th>Status</Th>
                <Th className="hidden sm:table-cell">Contact</Th>
                <Th className="hidden md:table-cell">Requested</Th>
                <Th className="w-28"><span className="sr-only">Actions</span></Th>
              </tr>
            </THead>
            <TBody>
              {list.data.items.map((r) => (
                <Tr key={r.id}>
                  <Td><Badge tone={r.type === 'ERASURE' ? 'critical' : 'neutral'}>{r.type.toLowerCase()}</Badge></Td>
                  <Td>
                    <StatusBadge status={r.status} />
                    {r.error ? <span className="ml-2 text-2xs text-critical">{r.error}</span> : null}
                  </Td>
                  <Td className="hidden font-mono text-2xs text-ink-soft sm:table-cell">
                    {r.contactId ? <Link href={`/contacts/${r.contactId}`} className="hover:underline">{r.contactId.slice(0, 8)}</Link> : 'erased'}
                  </Td>
                  <Td className="hidden text-ink-soft md:table-cell">{formatDateTime(r.createdAt)}</Td>
                  <Td className="text-right">
                    {r.type === 'EXPORT' && r.status === 'COMPLETED' && r.hasResult ? (
                      <Button size="sm" onClick={() => download.mutate(r.id)} loading={download.isPending && download.variables === r.id}>Download</Button>
                    ) : null}
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
          {list.data.total > PAGE_SIZE ? <Pagination page={page} pageSize={PAGE_SIZE} total={list.data.total} onPage={setPage} /> : null}
        </>
      )}
    </Section>
  );
}
