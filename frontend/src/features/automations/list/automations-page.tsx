'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { StatusBadge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Select } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Pagination } from '@/components/ui/pagination';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/states';
import { TBody, THead, Table, Td, Th, Tr } from '@/components/ui/table';
import { useUrlState } from '@/hooks/use-url-state';
import { ApiError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { formatRelative } from '@/lib/utils';
import { useExecutions, useWorkflows } from '../api';
import { humanize, TRIGGER_TYPES } from '../types';
import { NewAutomationDialog } from './new-automation-dialog';
import { TemplateLibrary } from './template-library';

export const NO_ACCESS = new ApiError(403, 'FORBIDDEN', 'Forbidden');

export function AutomationsPage() {
  const { can } = useAuth();
  const url = useUrlState();
  const status = url.get('status');
  const triggerType = url.get('trigger');
  const page = Number(url.get('page', '1')) || 1;
  const allowed = can('automations:read');
  const canWrite = can('automations:write');
  const [creating, setCreating] = useState(false);
  const list = useWorkflows({ status: status || undefined, triggerType: triggerType || undefined, page }, allowed);
  // The workflow list has no last run column, so one request for recent runs fills it in.
  const recent = useExecutions({ page: 1, pageSize: 200 }, { enabled: allowed });
  const lastRun = useMemo(() => {
    const map = new Map<string, string>();
    for (const e of recent.data?.items ?? []) if (!map.has(e.workflowId)) map.set(e.workflowId, e.startedAt);
    return map;
  }, [recent.data]);

  if (!allowed) return <ErrorState error={NO_ACCESS} />;
  const filtered = Boolean(status || triggerType);

  return (
    <div className="pb-10">
      <PageHeader
        title="Automations"
        description="Flows that run on their own when a customer writes, orders or drops a cart."
        actions={
          <>
            <Link href="/automations/executions" className={buttonVariants({ variant: 'secondary' })}>
              Runs
            </Link>
            {canWrite ? (
              <Button variant="primary" onClick={() => setCreating(true)}>
                New automation
              </Button>
            ) : null}
          </>
        }
      />
      <section aria-labelledby="yours" className="grid gap-3 px-4 pt-5 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 id="yours" className="run-in text-lg">
            Your automations
          </h2>
          <div className="flex flex-wrap gap-2">
            <Select aria-label="Filter by status" className="w-36" value={status} onChange={(e) => url.set({ status: e.target.value })}>
              <option value="">All statuses</option>
              {['DRAFT', 'ACTIVE', 'PAUSED', 'ARCHIVED'].map((s) => (
                <option key={s} value={s}>
                  {humanize(s.toLowerCase())}
                </option>
              ))}
            </Select>
            <Select aria-label="Filter by trigger" className="w-44" value={triggerType} onChange={(e) => url.set({ trigger: e.target.value })}>
              <option value="">All triggers</option>
              {TRIGGER_TYPES.map((t) => (
                <option key={t} value={t}>
                  {humanize(t)}
                </option>
              ))}
            </Select>
          </div>
        </div>
        <div className="border-y border-rule bg-sheet">
          {list.isPending ? (
            <SkeletonRows rows={4} />
          ) : list.isError ? (
            <ErrorState error={list.error} onRetry={() => void list.refetch()} />
          ) : list.data.items.length === 0 ? (
            filtered ? (
              <EmptyState title="Nothing matches these filters" body="Clear a filter to see every automation." action={<Button size="sm" onClick={() => url.set({ status: null, trigger: null })}>Clear filters</Button>} />
            ) : (
              <EmptyState
                title="No automations yet"
                body="Start from a ready-made flow below, such as order confirmation or cart recovery, or build one from a trigger."
                action={canWrite ? <Button size="sm" variant="primary" onClick={() => setCreating(true)}>New automation</Button> : undefined}
              />
            )
          ) : (
            <>
              <Table aria-label="Automations">
                <THead>
                  <tr>
                    <Th>Name</Th>
                    <Th>Status</Th>
                    <Th className="hidden sm:table-cell">Trigger</Th>
                    <Th className="hidden md:table-cell">Last run</Th>
                    <Th className="hidden lg:table-cell">Updated</Th>
                  </tr>
                </THead>
                <TBody>
                  {list.data.items.map((w) => (
                    <Tr key={w.id}>
                      <Td className="max-w-[14rem]">
                        <Link href={`/automations/${w.id}`} className="run-in block truncate text-ink hover:text-spot hover:underline">
                          {w.name}
                        </Link>
                        <span className="block truncate text-2xs text-ink-muted sm:hidden">{humanize(w.triggerType)}</span>
                      </Td>
                      <Td>
                        <StatusBadge status={w.status} />
                      </Td>
                      <Td className="hidden text-ink-soft sm:table-cell">{humanize(w.triggerType)}</Td>
                      <Td className="hidden tabular-nums text-ink-soft md:table-cell">
                        {lastRun.has(w.id) ? (
                          <Link className="hover:underline" href={`/automations/executions?workflowId=${w.id}`}>
                            {formatRelative(lastRun.get(w.id))}
                          </Link>
                        ) : (
                          <span className="text-ink-muted">No recent runs</span>
                        )}
                      </Td>
                      <Td className="hidden tabular-nums text-ink-soft lg:table-cell">{formatRelative(w.updatedAt)}</Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
              <Pagination page={page} pageSize={list.data.pageSize} total={list.data.total} onPage={(p) => url.set({ page: p })} />
            </>
          )}
        </div>
      </section>
      <TemplateLibrary canWrite={canWrite} />
      {creating ? <NewAutomationDialog open={creating} onOpenChange={setCreating} /> : null}
    </div>
  );
}
