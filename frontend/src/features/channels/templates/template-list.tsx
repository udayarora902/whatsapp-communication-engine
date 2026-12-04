'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { StatusBadge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/input';
import { Pagination } from '@/components/ui/pagination';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { useDebounced } from '@/hooks/use-debounced';
import { useUrlState } from '@/hooks/use-url-state';
import { apiFetch } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { formatRelative } from '@/lib/utils';
import { useChannels } from '../api';
import { NoAccess, toastError, type Paginated } from '../shared';
import { CATEGORIES, LANGUAGES } from './model';

interface TemplateRow {
  id: string;
  name: string;
  language: string;
  category: string;
  status: string;
  channelId: string;
  rejectionReason: string | null;
  updatedAt: string;
}

const STATUSES = ['APPROVED', 'PENDING', 'REJECTED', 'PAUSED', 'DISABLED', 'DRAFT'];
const PAGE_SIZE = 25;

export function TemplateList() {
  const { can } = useAuth();
  const url = useUrlState();
  const qc = useQueryClient();
  const [search, setSearch] = useState(url.get('q'));
  const q = useDebounced(search);
  const filters = { status: url.get('status'), category: url.get('category'), language: url.get('language'), channelId: url.get('channel'), page: Number(url.get('page', '1')) || 1 };
  const channels = useChannels(can('channels:read'));
  const params = new URLSearchParams({ page: String(filters.page), pageSize: String(PAGE_SIZE) });
  for (const [k, v] of Object.entries({ status: filters.status, category: filters.category, language: filters.language, channelId: filters.channelId, search: q.trim() })) if (v) params.set(k, v);
  const list = useQuery({
    queryKey: ['templates', params.toString()],
    queryFn: () => apiFetch<Paginated<TemplateRow>>(`/templates?${params}`),
    placeholderData: keepPreviousData,
    enabled: can('templates:read'),
  });
  const sync = useMutation({
    mutationFn: async () => {
      const targets = (channels.data ?? []).filter((c) => c.provider === 'META_CLOUD' && (!filters.channelId || c.id === filters.channelId));
      let synced = 0;
      for (const c of targets) synced += (await apiFetch<{ synced: number }>('/templates/sync', { method: 'POST', json: { channelId: c.id } })).synced;
      return { synced, channels: targets.length };
    },
    onSuccess: (r) => {
      toast.success(r.channels === 0 ? 'No Cloud API numbers to sync' : `Synced ${r.synced} templates from Meta`);
      void qc.invalidateQueries({ queryKey: ['templates'] });
    },
    onError: toastError,
  });
  const [deleting, setDeleting] = useState<TemplateRow | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => apiFetch<void>(`/templates/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setDeleting(null);
      toast.success('Template deleted');
      void qc.invalidateQueries({ queryKey: ['templates'] });
    },
    onError: toastError,
  });

  if (!can('templates:read')) return <NoAccess what="templates" />;
  const channelName = new Map((channels.data ?? []).map((c) => [c.id, c.name]));
  const filtered = Object.values({ ...filters, page: undefined, q: q.trim() }).some(Boolean);

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-end gap-2 px-6">
        <Input aria-label="Search templates" placeholder="Search by name" value={search} onChange={(e) => { setSearch(e.target.value); url.set({ q: e.target.value }); }} className="w-56" />
        <Select aria-label="Status" value={filters.status} onChange={(e) => url.set({ status: e.target.value })} className="w-36">
          <option value="">All statuses</option>
          {STATUSES.map((s) => <option key={s} value={s}>{s.toLowerCase()}</option>)}
        </Select>
        <Select aria-label="Category" value={filters.category} onChange={(e) => url.set({ category: e.target.value })} className="w-36">
          <option value="">All categories</option>
          {CATEGORIES.map((c) => <option key={c} value={c}>{c.toLowerCase()}</option>)}
        </Select>
        <Select aria-label="Language" value={filters.language} onChange={(e) => url.set({ language: e.target.value })} className="w-36">
          <option value="">All languages</option>
          {LANGUAGES.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
        </Select>
        {(channels.data?.length ?? 0) > 1 ? (
          <Select aria-label="Number" value={filters.channelId} onChange={(e) => url.set({ channel: e.target.value })} className="w-44">
            <option value="">All numbers</option>
            {channels.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        ) : null}
        {can('templates:manage') ? <Button className="ml-auto" onClick={() => sync.mutate()} loading={sync.isPending}>Sync from Meta</Button> : null}
      </div>
      {list.isPending ? (
        <SkeletonRows />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : list.data.items.length === 0 ? (
        filtered ? (
          <EmptyState title="No templates match" body="Clear a filter or search for a different name." action={<Button size="sm" onClick={() => { setSearch(''); url.set({ q: null, status: null, category: null, language: null, channel: null }); }}>Clear filters</Button>} />
        ) : (
          <EmptyState title="No templates yet" body="Marketing and notification messages outside the 24 hour window must use a template approved by Meta." action={can('templates:manage') ? <Link href="/settings/templates/new" className={buttonVariants({ variant: 'primary' })}>New template</Link> : undefined} />
        )
      ) : (
        <div className={list.isPlaceholderData ? 'opacity-60' : undefined}>
          <Table>
            <THead>
              <tr>
                <Th>Name</Th><Th>Status</Th><Th className="hidden md:table-cell">Category</Th><Th className="hidden sm:table-cell">Language</Th>
                <Th className="hidden lg:table-cell">Number</Th><Th className="hidden text-right md:table-cell">Updated</Th><Th className="w-10"><span className="sr-only">Actions</span></Th>
              </tr>
            </THead>
            <TBody>
              {list.data.items.map((t) => (
                <Tr key={t.id}>
                  <Td>
                    <span className="run-in break-all">{t.name}</span>
                    {t.rejectionReason ? <p className="text-2xs text-critical">{t.rejectionReason}</p> : null}
                  </Td>
                  <Td><StatusBadge status={t.status} /></Td>
                  <Td className="hidden text-ink-soft md:table-cell">{t.category.toLowerCase()}</Td>
                  <Td className="hidden tabular-nums sm:table-cell">{t.language}</Td>
                  <Td className="hidden text-ink-soft lg:table-cell">{channelName.get(t.channelId) ?? ''}</Td>
                  <Td className="hidden text-right tabular-nums text-ink-soft md:table-cell">{formatRelative(t.updatedAt)}</Td>
                  <Td>
                    {can('templates:manage') ? (
                      <Button variant="ghost" size="icon" aria-label={`Delete ${t.name}`} onClick={() => setDeleting(t)}><Trash2 /></Button>
                    ) : null}
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
          <Pagination page={filters.page} pageSize={PAGE_SIZE} total={list.data.total} onPage={(p) => url.set({ page: p }, { resetPage: false })} />
        </div>
      )}
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete ${deleting?.name ?? 'template'}?`}
        body="The template is removed here and from Meta. Campaigns and automations that use it will fail to send."
        confirmLabel="Delete template"
        pending={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting.id)}
      />
    </div>
  );
}
