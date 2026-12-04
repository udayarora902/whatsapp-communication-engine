'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { BoxedListing } from '@/components/ui/boxed-listing';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Select } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Pagination } from '@/components/ui/pagination';
import { EmptyState, ErrorState, Skeleton, SkeletonRows } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { apiFetch } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { formatDateTime } from '@/lib/utils';
import { copyText, NoAccess, RuledFigures, Section, toastError, type Paginated } from '../shared';
import type { Integration } from './integration-list';
import { providerLabel } from './providers';
import { OAuthResultNotice } from './oauth-result-notice';

interface IntegrationEvent {
  id: string;
  eventType: string;
  status: string;
  error: string | null;
  receivedAt: string;
  processedAt: string | null;
}

const EVENT_STATUSES = ['RECEIVED', 'PROCESSING', 'PROCESSED', 'FAILED', 'SKIPPED'];

function Events({ id, manage }: { id: string; manage: boolean }) {
  const qc = useQueryClient();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const events = useQuery({
    queryKey: ['integrations', id, 'events', status, page],
    queryFn: () => apiFetch<Paginated<IntegrationEvent>>(`/integrations/${id}/events?page=${page}&pageSize=25${status ? `&status=${status}` : ''}`),
    placeholderData: keepPreviousData,
  });
  const retry = useMutation({
    mutationFn: (eventId: string) => apiFetch(`/integrations/${id}/events/${eventId}/retry`, { method: 'POST' }),
    onSuccess: () => { toast.success('Event queued again'); void qc.invalidateQueries({ queryKey: ['integrations', id, 'events'] }); },
    onError: toastError,
  });
  return (
    <Section
      title="Events"
      actions={
        <Select aria-label="Event status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="w-40">
          <option value="">All events</option>
          {EVENT_STATUSES.map((s) => <option key={s} value={s}>{s.toLowerCase()}</option>)}
        </Select>
      }
    >
      {events.isPending ? <SkeletonRows rows={3} /> : events.isError ? <ErrorState error={events.error} onRetry={() => events.refetch()} /> : events.data.items.length === 0 ? (
        <EmptyState title={status ? 'No events with this status' : 'No events received yet'} body="Webhook deliveries from the provider appear here as they arrive." />
      ) : (
        <div>
          <Table>
            <THead><tr><Th>Event</Th><Th>Status</Th><Th className="hidden text-right sm:table-cell">Received</Th><Th className="w-20"><span className="sr-only">Action</span></Th></tr></THead>
            <TBody>
              {events.data.items.map((e) => (
                <Tr key={e.id}>
                  <Td><span className="font-medium">{e.eventType}</span>{e.error ? <p className="text-2xs text-critical">{e.error}</p> : null}</Td>
                  <Td><StatusBadge status={e.status} /></Td>
                  <Td className="hidden whitespace-nowrap text-right tabular-nums text-ink-soft sm:table-cell">{formatDateTime(e.receivedAt)}</Td>
                  <Td className="text-right">
                    {manage && e.status === 'FAILED' ? <Button size="sm" onClick={() => retry.mutate(e.id)} loading={retry.isPending && retry.variables === e.id}>Retry</Button> : null}
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
          <Pagination page={page} pageSize={25} total={events.data.total} onPage={setPage} />
        </div>
      )}
    </Section>
  );
}

export function IntegrationDetail({ id }: { id: string }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const key = ['integrations', id];
  const integration = useQuery({ queryKey: key, queryFn: () => apiFetch<Integration>(`/integrations/${id}`), enabled: can('integrations:read') });
  const [confirm, setConfirm] = useState(false);
  const test = useMutation({
    mutationFn: () => apiFetch<{ healthy: boolean; error?: string }>(`/integrations/${id}/test`, { method: 'POST' }),
    onSuccess: (r) => {
      if (r.healthy) toast.success('Connection works');
      else toast.error(r.error ?? 'The provider did not respond as expected');
      void qc.invalidateQueries({ queryKey: key });
    },
    onError: toastError,
  });
  const disconnect = useMutation({
    mutationFn: () => apiFetch<Integration>(`/integrations/${id}/disconnect`, { method: 'POST' }),
    onSuccess: () => { setConfirm(false); toast.success('Disconnected'); void qc.invalidateQueries({ queryKey: ['integrations'] }); },
    onError: toastError,
  });
  if (!can('integrations:read')) return <NoAccess what="integrations" />;
  if (integration.isPending) return <div className="p-6"><Skeleton className="h-60 w-full" /></div>;
  if (integration.isError) return <ErrorState error={integration.error} onRetry={() => integration.refetch()} />;
  const i = integration.data;
  const manage = can('integrations:manage');
  const active = i.status !== 'DISCONNECTED';

  return (
    <div className="grid gap-6 pb-10">
      <PageHeader
        title={i.name}
        description={<span className="flex items-center gap-2">{providerLabel(i.provider)}<StatusBadge status={i.status} /></span>}
        actions={
          <>
            <Link href="/settings/integrations" className="text-sm text-spot underline">All integrations</Link>
            {manage && active ? <Button size="sm" onClick={() => test.mutate()} loading={test.isPending}>Test connection</Button> : null}
          </>
        }
      />
      <div className="grid max-w-5xl gap-8 px-6">
        <OAuthResultNotice />
        {i.status === 'ERROR' ? (
          <BoxedListing heading="Integration failing">
            {i.healthDetails?.error ?? 'The last health check failed.'} Check the credentials at the provider, then test the connection again.
          </BoxedListing>
        ) : null}
        <Section title="Health">
          <RuledFigures
            className="max-w-xl"
            rows={[
              ['Status', i.status.toLowerCase()],
              ['Account', i.externalAccountId ?? 'Unknown'],
              ['Last checked', i.lastHealthAt ? formatDateTime(i.lastHealthAt) : 'Never'],
              ['Last sync', i.lastSyncAt ? formatDateTime(i.lastSyncAt) : 'Never'],
            ]}
          />
          {i.webhookUrl ? (
            <div className="grid max-w-3xl gap-1">
              <p className="label-caps">Webhook URL for the provider</p>
              <div className="flex flex-wrap items-center gap-2">
                <code className="min-w-0 flex-1 break-all bg-paper-sunk px-2 py-1 text-2xs">{i.webhookUrl}</code>
                <Button size="sm" onClick={() => copyText(i.webhookUrl ?? '', 'Webhook URL copied')}>Copy</Button>
              </div>
            </div>
          ) : null}
        </Section>
        <Events id={id} manage={manage} />
        {manage && active ? (
          <Section title="Disconnect">
            <p className="max-w-[65ch] text-sm text-ink-soft">Stops receiving events and removes stored credentials. Automations that rely on this store stop triggering.</p>
            <div><Button variant="danger" onClick={() => setConfirm(true)}>Disconnect {providerLabel(i.provider)}</Button></div>
          </Section>
        ) : null}
      </div>
      <ConfirmDialog open={confirm} onOpenChange={setConfirm} title={`Disconnect ${i.name}?`} body="Events stop immediately. You can connect again later with new credentials." confirmLabel="Disconnect" pending={disconnect.isPending} onConfirm={() => disconnect.mutate()} />
    </div>
  );
}
