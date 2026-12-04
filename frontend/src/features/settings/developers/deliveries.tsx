'use client';

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/input';
import { Pagination } from '@/components/ui/pagination';
import { Sheet } from '@/components/ui/sheet';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/states';
import { apiFetch, describeError } from '@/lib/api/client';
import { formatDateTime, formatNumber } from '@/lib/utils';
import type { Paginated } from '../team/api';
import type { WebhookView } from './webhook-sheet';

interface Delivery {
  id: string;
  eventType: string;
  status: 'PENDING' | 'DELIVERED' | 'FAILED' | 'EXHAUSTED' | string;
  attemptCount: number;
  responseStatus: number | null;
  responseBody: string | null;
  error: string | null;
  nextAttemptAt: string | null;
  deliveredAt: string | null;
  createdAt: string;
  durationMs: number | null;
}

const PAGE_SIZE = 20;

// Deliveries keep changing while retries run, so the list polls only while something is pending.
export function DeliveriesSheet({ webhook, onOpenChange }: { webhook: WebhookView | null; onOpenChange: (o: boolean) => void }) {
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const id = webhook?.id;
  const list = useQuery({
    queryKey: ['settings', 'webhook-deliveries', id, page, status],
    queryFn: () => apiFetch<Paginated<Delivery>>(`/webhooks/subscriptions/${id}/deliveries?page=${page}&pageSize=${PAGE_SIZE}${status ? `&status=${status}` : ''}`),
    enabled: !!id,
    placeholderData: keepPreviousData,
    refetchInterval: (q) => (q.state.data?.items.some((d) => d.status === 'PENDING') ? 4000 : false),
  });
  const replay = useMutation({
    mutationFn: (deliveryId: string) => apiFetch(`/webhooks/subscriptions/${id}/deliveries/${deliveryId}/replay`, { method: 'POST' }),
    onSuccess: () => {
      toast.success('Delivery queued again');
      void queryClient.invalidateQueries({ queryKey: ['settings', 'webhook-deliveries', id] });
    },
    onError: (e) => toast.error(describeError(e)),
  });
  return (
    <Sheet
      open={!!webhook}
      onOpenChange={onOpenChange}
      title="Deliveries"
      description={<span className="break-all font-mono">{webhook?.url}</span>}
      className="w-[min(46rem,100vw)]"
    >
      <div className="grid gap-3">
        <Select aria-label="Filter by status" className="w-44" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="">All statuses</option>
          <option value="PENDING">Pending</option>
          <option value="DELIVERED">Delivered</option>
          <option value="FAILED">Failed, retrying</option>
          <option value="EXHAUSTED">Gave up</option>
        </Select>
        {list.isPending ? (
          <SkeletonRows rows={4} />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : list.data.items.length === 0 ? (
          <EmptyState title="No deliveries yet" body="Send a test ping, or wait for one of the subscribed events to happen." />
        ) : (
          <ul aria-label="Delivery attempts" className="divide-y divide-rule border-y border-rule">
            {list.data.items.map((d) => (
              <li key={d.id} className="grid gap-1 py-2.5">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="run-in font-mono">{d.eventType}</span>
                  <StatusBadge status={d.status} />
                  <span className="text-2xs text-ink-muted tabular-nums">
                    {formatDateTime(d.createdAt)}, {d.attemptCount} attempt{d.attemptCount === 1 ? '' : 's'}
                    {d.responseStatus ? `, HTTP ${d.responseStatus}` : ''}
                    {d.durationMs !== null ? `, ${formatNumber(d.durationMs)} ms` : ''}
                  </span>
                  {d.status !== 'PENDING' ? (
                    <Button size="sm" variant="ghost" className="ml-auto" onClick={() => replay.mutate(d.id)} loading={replay.isPending && replay.variables === d.id}>
                      Replay
                    </Button>
                  ) : null}
                </div>
                {d.error ? <p className="text-sm text-critical">{d.error}</p> : null}
                {d.nextAttemptAt && d.status !== 'DELIVERED' ? <p className="text-2xs text-ink-muted">Next attempt {formatDateTime(d.nextAttemptAt)}</p> : null}
                {d.responseBody ? (
                  <pre className="max-h-24 overflow-auto rounded-control bg-paper-sunk px-2 py-1 font-mono text-2xs text-ink-soft">{d.responseBody.slice(0, 1000)}</pre>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {list.data && list.data.total > PAGE_SIZE ? <Pagination page={page} pageSize={PAGE_SIZE} total={list.data.total} onPage={setPage} /> : null}
      </div>
    </Sheet>
  );
}
