'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input, Select } from '@/components/ui/input';
import { Pagination } from '@/components/ui/pagination';
import { Sheet } from '@/components/ui/sheet';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { apiFetch } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { formatRelative } from '@/lib/utils';
import { useChannels } from '../api';
import { FormError, NoAccess, type Paginated } from '../shared';
import { FLOW_CATEGORIES, STARTER_FLOW } from './flow-json';

export interface FlowRow {
  id: string;
  name: string;
  status: 'DRAFT' | 'PUBLISHED' | 'DEPRECATED';
  channelId: string;
  categories: string[];
  metaFlowId: string | null;
  definition: Record<string, unknown>;
  validationErrors: Array<{ error?: string; message?: string } | string> | null;
  publishedAt: string | null;
  updatedAt: string;
}

function CreateFlowSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const qc = useQueryClient();
  const channels = useChannels();
  const meta = (channels.data ?? []).filter((c) => c.provider === 'META_CLOUD');
  const [name, setName] = useState('');
  const [channelId, setChannelId] = useState('');
  const [category, setCategory] = useState<string>('LEAD_GENERATION');
  const [error, setError] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: () => apiFetch<FlowRow>('/whatsapp-flows', { method: 'POST', json: { name: name.trim(), channelId, categories: [category], definition: JSON.parse(STARTER_FLOW) } }),
    onSuccess: (flow) => {
      void qc.invalidateQueries({ queryKey: ['flows'] });
      router.push(`/settings/flows/${flow.id}`);
    },
  });
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title="New flow"
      description="Starts from a one screen form you can edit as Flow JSON."
      footer={<Button variant="primary" form="new-flow" type="submit" loading={create.isPending}>Create flow</Button>}
    >
      <form
        id="new-flow"
        noValidate
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return setError('Name the flow');
          if (!channelId) return setError('Choose a Cloud API number');
          setError(null);
          create.mutate();
        }}
      >
        <Field label="Name"><Input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="WhatsApp number" hint={meta.length === 0 ? 'Flows need a number connected through the Cloud API.' : undefined}>
          <Select value={channelId} onChange={(e) => setChannelId(e.target.value)}>
            <option value="">Choose a number</option>
            {meta.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <Field label="Category">
          <Select value={category} onChange={(e) => setCategory(e.target.value)}>
            {FLOW_CATEGORIES.map((c) => <option key={c} value={c}>{c.toLowerCase().replace(/_/g, ' ')}</option>)}
          </Select>
        </Field>
        {error ? <p role="alert" className="text-sm text-critical">{error}</p> : null}
        <FormError error={create.error} />
      </form>
    </Sheet>
  );
}

export function FlowList() {
  const { can } = useAuth();
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const list = useQuery({
    queryKey: ['flows', { page }],
    queryFn: () => apiFetch<Paginated<FlowRow>>(`/whatsapp-flows?page=${page}&pageSize=25`),
    placeholderData: keepPreviousData,
    enabled: can('templates:read'),
  });
  if (!can('templates:read')) return <NoAccess what="WhatsApp flows" />;
  const newButton = can('templates:manage') ? <Button variant="primary" onClick={() => setCreating(true)}>New flow</Button> : null;
  return (
    <div className="grid gap-3">
      <div className="flex justify-end px-6">{newButton}</div>
      {list.isPending ? <SkeletonRows /> : list.isError ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : list.data.items.length === 0 ? (
        <EmptyState title="No flows yet" body="Flows are in chat forms for sign ups, bookings and surveys. Responses can update contact attributes." action={newButton ?? undefined} />
      ) : (
        <div>
          <Table>
            <THead><tr><Th>Name</Th><Th>Status</Th><Th className="hidden sm:table-cell">Category</Th><Th className="hidden text-right sm:table-cell">Updated</Th></tr></THead>
            <TBody>
              {list.data.items.map((f) => (
                <Tr key={f.id}>
                  <Td><Link href={`/settings/flows/${f.id}`} className="run-in hover:underline">{f.name}</Link></Td>
                  <Td><StatusBadge status={f.status} /></Td>
                  <Td className="hidden text-ink-soft sm:table-cell">{f.categories.map((c) => c.toLowerCase().replace(/_/g, ' ')).join(', ')}</Td>
                  <Td className="hidden text-right tabular-nums text-ink-soft sm:table-cell">{formatRelative(f.updatedAt)}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
          <Pagination page={page} pageSize={25} total={list.data.total} onPage={setPage} />
        </div>
      )}
      <CreateFlowSheet open={creating} onOpenChange={setCreating} />
    </div>
  );
}
