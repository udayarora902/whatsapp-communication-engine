'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog, Dialog } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Pagination } from '@/components/ui/pagination';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { ApiError, apiFetch, describeError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { formatNumber } from '@/lib/utils';
import type { Paginated } from '../team/api';
import { FormError, Section } from '../shared/section';

interface ClientRow {
  id: string;
  name: string;
  isActive: boolean;
  memberCount: number;
  channelCount: number;
  messagesThisMonth: number;
  subscription: { status: string; planKey: string; planName: string } | null;
}

const PAGE_SIZE = 25;

function describeAgencyError(e: unknown): string {
  if (e instanceof ApiError && e.code === 'AGENCY_CLIENT_OWNER_REQUIRED')
    return 'This client has no active owner of its own. Open the client workspace, make one of its members an owner, then detach it.';
  return describeError(e);
}

export function AgencyClients() {
  const { reload } = useAuth();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);
  const [detaching, setDetaching] = useState<ClientRow | null>(null);
  const list = useQuery({
    queryKey: ['settings', 'agency', 'clients', page],
    queryFn: () => apiFetch<Paginated<ClientRow>>(`/agency/clients?page=${page}&pageSize=${PAGE_SIZE}`),
    placeholderData: keepPreviousData,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['settings', 'agency'] });
  const create = useMutation({
    mutationFn: (n: string) => apiFetch<{ id: string; name: string }>('/agency/clients', { method: 'POST', json: { name: n } }),
    onSuccess: (c) => {
      toast.success(`${c.name} created`);
      setCreating(false);
      setName('');
      void refresh();
      void reload();
    },
  });
  const detach = useMutation({
    mutationFn: (id: string) => apiFetch(`/agency/clients/${id}/detach`, { method: 'POST', json: {} }),
    onSuccess: () => {
      toast.success('Client detached');
      setDetaching(null);
      void refresh();
      void reload();
    },
  });
  function submit(e: FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length < 2 || trimmed.length > 120) return setNameError('Use 2 to 120 characters');
    setNameError(null);
    create.mutate(trimmed);
  }
  const add = <Button variant="primary" onClick={() => setCreating(true)}><Plus /> New client workspace</Button>;
  return (
    <Section id="clients" title="Client workspaces" description="Workspaces you run for clients. Your agency team can open them from the workspace switcher." actions={list.data?.items.length ? add : null}>
      {list.isPending ? (
        <SkeletonRows rows={3} />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : list.data.items.length === 0 ? (
        <EmptyState title="No client workspaces yet" body="Create one per client brand. Each keeps its own contacts, numbers and billing." action={add} />
      ) : (
        <>
          <Table aria-label="Client workspaces">
            <THead>
              <tr>
                <Th>Client</Th>
                <Th>Plan</Th>
                <Th className="hidden text-right sm:table-cell">Members</Th>
                <Th className="hidden text-right sm:table-cell">Numbers</Th>
                <Th className="hidden text-right md:table-cell">Messages this month</Th>
                <Th className="w-24"><span className="sr-only">Actions</span></Th>
              </tr>
            </THead>
            <TBody>
              {list.data.items.map((c) => (
                <Tr key={c.id}>
                  <Td><span className="run-in">{c.name}</span> {!c.isActive ? <StatusBadge status="PAUSED" /> : null}</Td>
                  <Td>{c.subscription ? <>{c.subscription.planName} <StatusBadge status={c.subscription.status} /></> : <span className="text-ink-muted">No plan</span>}</Td>
                  <Td className="hidden text-right tabular-nums sm:table-cell">{formatNumber(c.memberCount)}</Td>
                  <Td className="hidden text-right tabular-nums sm:table-cell">{formatNumber(c.channelCount)}</Td>
                  <Td className="hidden text-right tabular-nums md:table-cell">{formatNumber(c.messagesThisMonth)}</Td>
                  <Td className="text-right"><Button size="sm" variant="danger" onClick={() => setDetaching(c)}>Detach</Button></Td>
                </Tr>
              ))}
            </TBody>
          </Table>
          {list.data.total > PAGE_SIZE ? <Pagination page={page} pageSize={PAGE_SIZE} total={list.data.total} onPage={setPage} /> : null}
        </>
      )}
      <Dialog open={creating} onOpenChange={setCreating} title="New client workspace" description="You become its manager through the agency. Invite the client's own team from inside it.">
        <form onSubmit={submit} className="grid gap-3" noValidate>
          <Field label="Client name" error={nameError ?? undefined}>
            <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          </Field>
          <FormError message={create.error ? describeAgencyError(create.error) : null} />
          <div className="flex justify-end gap-2">
            <Button onClick={() => setCreating(false)}>Cancel</Button>
            <Button type="submit" variant="primary" loading={create.isPending}>Create workspace</Button>
          </div>
        </form>
      </Dialog>
      <ConfirmDialog
        open={!!detaching}
        onOpenChange={(o) => {
          if (!o) {
            setDetaching(null);
            detach.reset();
          }
        }}
        title={`Detach ${detaching?.name ?? 'client'}?`}
        body={
          <>
            The client keeps its workspace and data, but your agency team loses access to it.
            {detach.error ? <span role="alert" className="mt-2 block font-medium text-critical">{describeAgencyError(detach.error)}</span> : null}
          </>
        }
        confirmLabel="Detach client"
        pending={detach.isPending}
        onConfirm={() => detaching && detach.mutate(detaching.id)}
      />
    </Section>
  );
}
