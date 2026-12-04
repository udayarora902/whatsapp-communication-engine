'use client';

import { useState } from 'react';
import { StatusBadge } from '@/components/ui/badge';
import { Pagination } from '@/components/ui/pagination';
import { Sheet } from '@/components/ui/sheet';
import { EmptyState, ErrorState, Skeleton, SkeletonRows } from '@/components/ui/states';
import { TBody, THead, Table, Td, Th, Tr } from '@/components/ui/table';
import { formatDateTime, formatNumber, formatPercent, formatRelative } from '@/lib/utils';
import { useAgentMetrics, useAgentRun, useAgentRuns, useFeedbackSummary } from '../api';
import { formatUsdMicros } from '../types';

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-0.5 border-l border-rule pl-3 first:border-l-0 first:pl-0">
      <dt className="label-caps">{label}</dt>
      <dd className="text-xl font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

export function AgentSummary({ agentId }: { agentId: string }) {
  const metrics = useAgentMetrics(agentId);
  const feedback = useFeedbackSummary(agentId);
  if (metrics.isPending) return <Skeleton className="h-16" />;
  if (metrics.isError) return <ErrorState error={metrics.error} onRetry={() => void metrics.refetch()} />;
  const m = metrics.data;
  const f = feedback.data;
  return (
    <div className="grid gap-3">
      <dl className="grid grid-cols-2 gap-y-3 sm:grid-cols-3 lg:grid-cols-6">
        <Figure label="Runs, 30 days" value={formatNumber(m.totalRuns)} />
        <Figure label="Handed over" value={formatPercent(m.escalationRate)} />
        <Figure label="Failed" value={formatNumber(m.byStatus.FAILED)} />
        <Figure label="Avg reply time" value={`${formatNumber(m.averageLatencyMs)} ms`} />
        <Figure label="Spend" value={formatUsdMicros(m.costMicros)} />
        <Figure label="Rated good" value={f && f.positiveRate !== null ? `${formatPercent(f.positiveRate, 0)} of ${f.total}` : 'No ratings'} />
      </dl>
      {f && f.recent.some((r) => r.comment) ? (
        <ul className="grid gap-1 text-sm text-ink-soft">
          {f.recent
            .filter((r) => r.comment)
            .slice(0, 3)
            .map((r) => (
              <li key={r.id}>
                <span className={r.rating === 'down' ? 'text-critical' : 'text-success'}>{r.rating === 'down' ? 'Bad' : 'Good'}:</span> {r.comment}
              </li>
            ))}
        </ul>
      ) : null}
    </div>
  );
}

function RunDetail({ agentId, runId, onClose }: { agentId: string; runId: string; onClose: () => void }) {
  const run = useAgentRun(agentId, runId);
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title="AI run" description={run.data ? formatDateTime(run.data.createdAt) : undefined}>
      {run.isPending ? (
        <SkeletonRows rows={4} />
      ) : run.isError ? (
        <ErrorState error={run.error} onRetry={() => void run.refetch()} />
      ) : (
        <div className="grid gap-4 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={run.data.status} />
            <span className="text-ink-soft">
              {run.data.provider} {run.data.model}, {formatNumber(run.data.inputTokens + run.data.outputTokens)} tokens, {formatUsdMicros(run.data.costMicros)}
              {run.data.latencyMs !== null ? `, ${formatNumber(run.data.latencyMs)} ms` : ''}
            </span>
          </div>
          {run.data.error ? <p className="text-critical">{run.data.error}</p> : null}
          <section className="grid gap-1">
            <h3 className="label-caps">Tool calls</h3>
            {run.data.toolCalls.length === 0 ? <p className="text-ink-soft">None.</p> : null}
            {run.data.toolCalls.map((t, i) => (
              <details key={i}>
                <summary className={t.ok ? '' : 'text-critical'}>{t.name} ({t.durationMs} ms)</summary>
                <pre className="mt-1 max-h-48 overflow-auto bg-paper-sunk p-2 font-mono text-xs whitespace-pre-wrap">{JSON.stringify(t, null, 2)}</pre>
              </details>
            ))}
          </section>
          <section className="grid gap-1">
            <h3 className="label-caps">Knowledge used</h3>
            {run.data.retrievedChunks.length === 0 ? <p className="text-ink-soft">None.</p> : null}
            {run.data.retrievedChunks.map((c) => (
              <details key={c.chunkId}>
                <summary>{c.missing ? 'Removed after this run' : c.sourceName}</summary>
                {c.content ? <p className="mt-1 bg-paper-sunk p-2 whitespace-pre-wrap">{c.content}</p> : null}
              </details>
            ))}
          </section>
        </div>
      )}
    </Sheet>
  );
}

export function RunsPanel({ agentId }: { agentId: string }) {
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const runs = useAgentRuns(agentId, page);
  return (
    <div className="grid gap-5">
      <AgentSummary agentId={agentId} />
      <div className="border-y border-rule bg-sheet">
        {runs.isPending ? (
          <SkeletonRows rows={5} />
        ) : runs.isError ? (
          <ErrorState error={runs.error} onRetry={() => void runs.refetch()} />
        ) : runs.data.items.length === 0 ? (
          <EmptyState title="No runs yet" body="Each reply the agent writes, in conversations or the playground, is listed here with its tools, sources and cost." />
        ) : (
          <>
            <Table aria-label="AI runs">
              <THead>
                <tr>
                  <Th>When</Th>
                  <Th>Status</Th>
                  <Th className="hidden sm:table-cell">Where</Th>
                  <Th className="hidden md:table-cell">Tools</Th>
                  <Th className="hidden md:table-cell">Cost</Th>
                </tr>
              </THead>
              <TBody>
                {runs.data.items.map((r) => (
                  <Tr key={r.id}>
                    <Td>
                      <button type="button" className="text-left font-medium hover:text-spot hover:underline" onClick={() => setOpen(r.id)}>
                        {formatRelative(r.createdAt)}
                      </button>
                    </Td>
                    <Td>
                      <StatusBadge status={r.status} />
                    </Td>
                    <Td className="hidden text-ink-soft sm:table-cell">{r.conversationId ? 'Conversation' : 'Playground'}</Td>
                    <Td className="hidden tabular-nums md:table-cell">{r.toolCalls.length}</Td>
                    <Td className="hidden tabular-nums md:table-cell">{formatUsdMicros(r.costMicros)}</Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
            <Pagination page={page} pageSize={runs.data.pageSize} total={runs.data.total} onPage={setPage} />
          </>
        )}
      </div>
      {open ? <RunDetail agentId={agentId} runId={open} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}
