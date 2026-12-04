'use client';

import Link from 'next/link';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input, Select } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Pagination } from '@/components/ui/pagination';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/states';
import { TBody, THead, Table, Td, Th, Tr } from '@/components/ui/table';
import { useUrlState } from '@/hooks/use-url-state';
import { useAuth } from '@/lib/auth/auth-context';
import { formatDateTime, formatRelative } from '@/lib/utils';
import { useExecutions, useWorkflows } from '../api';
import { NO_ACCESS } from '../list/automations-page';

const STATUSES = ['RUNNING', 'WAITING', 'COMPLETED', 'FAILED', 'CANCELLED'];

function toIso(date: string, endOfDay = false): string | undefined {
  if (!date) return undefined;
  const d = new Date(`${date}T00:00:00`);
  if (endOfDay) d.setDate(d.getDate() + 1);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

export function ExecutionsPage() {
  const { can } = useAuth();
  const url = useUrlState();
  const allowed = can('automations:read');
  const status = url.get('status');
  const workflowId = url.get('workflowId');
  const from = url.get('from');
  const to = url.get('to');
  const page = Number(url.get('page', '1')) || 1;
  const workflows = useWorkflows({ page: 1, pageSize: 200 }, allowed);
  const live = status === '' || status === 'RUNNING' || status === 'WAITING';
  const runs = useExecutions(
    { status: status || undefined, workflowId: workflowId || undefined, from: toIso(from), to: toIso(to, true), page },
    { enabled: allowed, live },
  );
  const names = new Map((workflows.data?.items ?? []).map((w) => [w.id, w.name]));

  if (!allowed) return <ErrorState error={NO_ACCESS} />;
  const filtered = Boolean(status || workflowId || from || to);

  return (
    <div className="pb-10">
      <PageHeader title="Automation runs" description="Every time an automation started, where it is now, and what each step did." actions={<Link href="/automations" className="text-sm text-spot underline-offset-4 hover:underline">All automations</Link>} />
      <div className="flex flex-wrap items-end gap-3 px-4 pt-5 sm:px-6">
        <Field label="Status" className="w-36">
          <Select value={status} onChange={(e) => url.set({ status: e.target.value })}>
            <option value="">Any status</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {s.toLowerCase()}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Automation" className="w-56">
          <Select value={workflowId} onChange={(e) => url.set({ workflowId: e.target.value })}>
            <option value="">All automations</option>
            {(workflows.data?.items ?? []).map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
            {workflowId && !names.has(workflowId) ? <option value={workflowId}>Selected automation</option> : null}
          </Select>
        </Field>
        <Field label="From" className="w-40">
          <Input type="date" value={from} max={to || undefined} onChange={(e) => url.set({ from: e.target.value })} />
        </Field>
        <Field label="To" className="w-40">
          <Input type="date" value={to} min={from || undefined} onChange={(e) => url.set({ to: e.target.value })} />
        </Field>
      </div>
      <div className="mt-4 border-y border-rule bg-sheet">
        {runs.isPending ? (
          <SkeletonRows rows={6} />
        ) : runs.isError ? (
          <ErrorState error={runs.error} onRetry={() => void runs.refetch()} />
        ) : runs.data.items.length === 0 ? (
          filtered ? (
            <EmptyState title="No runs match" body="Widen the dates or clear a filter." action={<Button size="sm" onClick={() => url.set({ status: null, workflowId: null, from: null, to: null })}>Clear filters</Button>} />
          ) : (
            <EmptyState title="No runs yet" body="Runs appear here once a published automation's trigger fires, for example when a customer sends a message." action={<Link className="text-sm text-spot underline" href="/automations">Open automations</Link>} />
          )
        ) : (
          <>
            <Table aria-label="Runs">
              <THead>
                <tr>
                  <Th>Automation</Th>
                  <Th>Status</Th>
                  <Th className="hidden sm:table-cell">Started</Th>
                  <Th className="hidden md:table-cell">Steps</Th>
                  <Th className="hidden md:table-cell">Problem</Th>
                </tr>
              </THead>
              <TBody>
                {runs.data.items.map((run) => (
                  <Tr key={run.id}>
                    <Td className="max-w-[16rem]">
                      <Link href={`/automations/executions/${run.id}`} className="block truncate font-medium hover:text-spot hover:underline">
                        {names.get(run.workflowId) ?? 'Automation run'}
                      </Link>
                      <span className="text-2xs text-ink-muted sm:hidden">{formatRelative(run.startedAt)}</span>
                    </Td>
                    <Td>
                      <StatusBadge status={run.status} />
                    </Td>
                    <Td className="hidden tabular-nums text-ink-soft sm:table-cell" title={formatDateTime(run.startedAt)}>
                      {formatRelative(run.startedAt)}
                    </Td>
                    <Td className="hidden tabular-nums md:table-cell">{run.stepCount}</Td>
                    <Td className="hidden max-w-[20rem] truncate text-critical md:table-cell">{run.error ?? ''}</Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
            <Pagination page={page} pageSize={runs.data.pageSize} total={runs.data.total} onPage={(p) => url.set({ page: p })} />
          </>
        )}
      </div>
    </div>
  );
}
