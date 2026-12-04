'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Input, Select } from '@/components/ui/input';
import { Pagination } from '@/components/ui/pagination';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { useDebounced } from '@/hooks/use-debounced';
import { useUrlState } from '@/hooks/use-url-state';
import { apiFetch } from '@/lib/api/client';
import { formatDateTime } from '@/lib/utils';
import type { Paginated } from '../team/api';

interface AuditEntry {
  id: string;
  action: string;
  resourceType: string;
  resourceId: string | null;
  actorType: string;
  actorUser: { id: string; fullName: string; email: string } | null;
  metadata: Record<string, unknown> | null;
  ipAddress: string | null;
  createdAt: string;
}

const PAGE_SIZE = 50;
const RESOURCE_TYPES = [
  'organization', 'member', 'invitation', 'role', 'user', 'api_key', 'webhook_subscription', 'sso_connection',
  'subscription', 'invoice', 'campaign', 'contact', 'channel', 'template', 'automation',
];

function summarize(metadata: AuditEntry['metadata']): string {
  if (!metadata || typeof metadata !== 'object') return '';
  const text = Object.entries(metadata)
    .filter(([, v]) => v !== null && v !== undefined && typeof v !== 'object')
    .map(([k, v]) => `${k}: ${String(v)}`)
    .join(', ');
  return text.length > 140 ? `${text.slice(0, 140)}...` : text;
}

export function AuditLog() {
  const url = useUrlState();
  const page = Math.max(1, Number(url.get('page', '1')) || 1);
  const resourceType = url.get('resource');
  const [action, setAction] = useState(url.get('action'));
  const debouncedAction = useDebounced(action.trim());
  useEffect(() => {
    if (debouncedAction !== url.get('action')) url.set({ action: debouncedAction });
  }, [debouncedAction, url]);
  const qs = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
  if (resourceType) qs.set('resourceType', resourceType);
  if (url.get('action')) qs.set('action', url.get('action'));
  const list = useQuery({
    queryKey: ['settings', 'audit', qs.toString()],
    queryFn: () => apiFetch<Paginated<AuditEntry>>(`/audit-logs?${qs.toString()}`),
    placeholderData: keepPreviousData,
  });
  const filtered = !!resourceType || !!url.get('action');
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-2" role="search">
        <Select aria-label="Resource" className="w-52" value={resourceType} onChange={(e) => url.set({ resource: e.target.value })}>
          <option value="">All resources</option>
          {RESOURCE_TYPES.map((t) => <option key={t} value={t}>{t.replace(/_/g, ' ')}</option>)}
        </Select>
        <Input aria-label="Action starts with" placeholder="Action, for example member. or api_key.created" className="w-72" value={action} onChange={(e) => setAction(e.target.value)} />
      </div>
      {list.isPending ? (
        <SkeletonRows rows={8} />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : list.data.items.length === 0 ? (
        <EmptyState
          title={filtered ? 'Nothing matches these filters' : 'No activity recorded yet'}
          body={filtered ? 'Clear the resource or action filter to see everything.' : 'Sign ins, role changes, key and billing changes are recorded here as they happen.'}
        />
      ) : (
        <div className={list.isPlaceholderData ? 'opacity-60' : undefined}>
          <Table aria-label="Audit log">
            <THead>
              <tr>
                <Th className="w-44">When</Th>
                <Th>Who</Th>
                <Th>Action</Th>
                <Th className="hidden lg:table-cell">Details</Th>
                <Th className="hidden xl:table-cell">IP</Th>
              </tr>
            </THead>
            <TBody>
              {list.data.items.map((e) => (
                <Tr key={e.id}>
                  <Td className="whitespace-nowrap tabular-nums text-ink-soft">{formatDateTime(e.createdAt)}</Td>
                  <Td>{e.actorUser ? <span title={e.actorUser.email}>{e.actorUser.fullName}</span> : <span className="text-ink-muted">{e.actorType.toLowerCase().replace(/_/g, ' ')}</span>}</Td>
                  <Td>
                    <span className="font-mono text-2xs">{e.action}</span>
                    <span className="block text-2xs text-ink-muted">{e.resourceType}{e.resourceId ? ` ${e.resourceId.slice(0, 8)}` : ''}</span>
                  </Td>
                  <Td className="hidden max-w-96 truncate text-2xs text-ink-soft lg:table-cell" title={summarize(e.metadata)}>{summarize(e.metadata)}</Td>
                  <Td className="hidden tabular-nums text-2xs text-ink-muted xl:table-cell">{e.ipAddress}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
          <Pagination page={page} pageSize={PAGE_SIZE} total={list.data.total} onPage={(p) => url.set({ page: p }, { resetPage: false })} />
        </div>
      )}
    </div>
  );
}
