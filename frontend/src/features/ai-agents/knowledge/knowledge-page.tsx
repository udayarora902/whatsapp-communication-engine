'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { Pagination } from '@/components/ui/pagination';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/states';
import { TBody, THead, Table, Td, Th, Tr } from '@/components/ui/table';
import { useUrlState } from '@/hooks/use-url-state';
import { describeError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { formatNumber, formatRelative } from '@/lib/utils';
import { NO_ACCESS } from '@/features/automations/list/automations-page';
import { searchKnowledge, useKnowledgeSources, useSourceMutations } from '../api';
import type { KnowledgeSource, RetrievedChunk } from '../types';
import { AddSourceDialog } from './add-source-dialog';

function SearchTester() {
  const [query, setQuery] = useState('');
  const [state, setState] = useState<{ pending: boolean; items?: RetrievedChunk[]; error?: string }>({ pending: false });
  const run = async (e: FormEvent) => {
    e.preventDefault();
    if (!query.trim() || state.pending) return;
    setState({ pending: true });
    try {
      const res = await searchKnowledge(query.trim());
      setState({ pending: false, items: res.items });
    } catch (error) {
      setState({ pending: false, error: describeError(error) });
    }
  };
  return (
    <section aria-labelledby="search-test" className="grid gap-2 px-4 pt-8 sm:px-6">
      <h2 id="search-test" className="run-in text-lg">
        Test a search
      </h2>
      <p className="text-sm text-ink-soft">See which passages an agent would read for a customer question.</p>
      <form onSubmit={run} className="flex max-w-2xl gap-2">
        <Input aria-label="Search question" value={query} maxLength={2000} onChange={(e) => setQuery(e.target.value)} placeholder="How long does delivery take?" />
        <Button type="submit" loading={state.pending} disabled={!query.trim()}>
          Search
        </Button>
      </form>
      {state.error ? <p role="alert" className="text-sm text-critical">{state.error}</p> : null}
      {state.items ? (
        state.items.length === 0 ? (
          <p className="text-sm text-ink-soft">Nothing relevant found. Add a source that answers this, or check it finished indexing.</p>
        ) : (
          <ol className="grid max-w-3xl divide-y divide-rule border-y border-rule">
            {state.items.map((c) => (
              <li key={c.chunkId} className="grid gap-1 py-2 text-sm">
                <span className="flex items-baseline justify-between gap-3">
                  <span className="run-in">{c.sourceName}</span>
                  <span className="text-2xs tabular-nums text-ink-muted">score {c.score?.toFixed(3)}</span>
                </span>
                <span className="line-clamp-3 text-ink-soft">{c.content}</span>
              </li>
            ))}
          </ol>
        )
      ) : null}
    </section>
  );
}

export function KnowledgePage() {
  const { can } = useAuth();
  const url = useUrlState();
  const page = Number(url.get('page', '1')) || 1;
  const status = url.get('status');
  const allowed = can('ai_agents:read');
  const canManage = can('knowledge:manage');
  const sources = useKnowledgeSources({ page, status: status || undefined }, allowed);
  const m = useSourceMutations();
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<KnowledgeSource | null>(null);
  if (!allowed) return <ErrorState error={NO_ACCESS} />;

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      toast.success(ok);
    } catch (e) {
      toast.error(describeError(e));
    }
  };

  return (
    <div className="pb-10">
      <PageHeader
        title="Knowledge"
        description="Policies, FAQs and pages your AI agents answer from. Sources are split into passages and indexed for search."
        actions={
          <>
            <Link href="/ai-agents" className="text-sm text-spot underline-offset-4 hover:underline">
              AI agents
            </Link>
            {canManage ? (
              <Button variant="primary" onClick={() => setAdding(true)}>
                Add knowledge
              </Button>
            ) : null}
          </>
        }
      />
      <div className="flex justify-end px-4 pt-4 sm:px-6">
        <Select aria-label="Filter by status" className="w-40" value={status} onChange={(e) => url.set({ status: e.target.value })}>
          <option value="">All statuses</option>
          {['PENDING', 'PROCESSING', 'READY', 'FAILED'].map((s) => (
            <option key={s} value={s}>
              {s.toLowerCase()}
            </option>
          ))}
        </Select>
      </div>
      <div className="mt-3 border-y border-rule bg-sheet">
        {sources.isPending ? (
          <SkeletonRows rows={4} />
        ) : sources.isError ? (
          <ErrorState error={sources.error} onRetry={() => void sources.refetch()} />
        ) : sources.data.items.length === 0 ? (
          <EmptyState
            title={status ? 'No sources with this status' : 'No knowledge yet'}
            body={status ? 'Clear the filter to see every source.' : 'Start with your shipping, returns and payment FAQs: they answer most customer questions.'}
            action={canManage && !status ? <Button size="sm" variant="primary" onClick={() => setAdding(true)}>Add knowledge</Button> : undefined}
          />
        ) : (
          <>
            <Table aria-label="Knowledge sources">
              <THead>
                <tr>
                  <Th>Source</Th>
                  <Th>Status</Th>
                  <Th className="hidden sm:table-cell">Type</Th>
                  <Th className="hidden md:table-cell">Passages</Th>
                  <Th className="hidden md:table-cell">Indexed</Th>
                  {canManage ? <Th className="text-right">Actions</Th> : null}
                </tr>
              </THead>
              <TBody>
                {sources.data.items.map((s) => (
                  <Tr key={s.id} data-testid={`source-${s.name}`}>
                    <Td className="max-w-[18rem]">
                      <span className="run-in block truncate">{s.name}</span>
                      {s.url ? <span className="block truncate text-2xs text-ink-muted">{s.url}</span> : null}
                      {s.status === 'FAILED' && s.error ? <span className="block text-2xs text-critical">{s.error}</span> : null}
                    </Td>
                    <Td>
                      <StatusBadge status={s.status} />
                    </Td>
                    <Td className="hidden text-ink-soft sm:table-cell">{s.type.toLowerCase()}</Td>
                    <Td className="hidden tabular-nums md:table-cell">{formatNumber(s.chunkCount)}</Td>
                    <Td className="hidden tabular-nums text-ink-soft md:table-cell">{s.indexedAt ? formatRelative(s.indexedAt) : 'Not yet'}</Td>
                    {canManage ? (
                      <Td className="whitespace-nowrap text-right">
                        <Button size="sm" variant="ghost" disabled={s.status === 'PROCESSING' || m.reindex.isPending} onClick={() => void act(() => m.reindex.mutateAsync(s.id), 'Reindexing')}>
                          Reindex
                        </Button>
                        <Button size="sm" variant="danger" className="ml-1" onClick={() => setDeleting(s)}>
                          Delete
                        </Button>
                      </Td>
                    ) : null}
                  </Tr>
                ))}
              </TBody>
            </Table>
            <Pagination page={page} pageSize={sources.data.pageSize} total={sources.data.total} onPage={(p) => url.set({ page: p })} />
          </>
        )}
      </div>
      <SearchTester />
      {adding ? <AddSourceDialog open={adding} onOpenChange={setAdding} /> : null}
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete ${deleting?.name ?? 'this source'}?`}
        body="Agents stop answering from it right away. Past runs that cited it will show it as removed."
        confirmLabel="Delete source"
        pending={m.remove.isPending}
        onConfirm={() => void act(() => m.remove.mutateAsync(deleting!.id), 'Source deleted').then(() => setDeleting(null))}
      />
    </div>
  );
}
