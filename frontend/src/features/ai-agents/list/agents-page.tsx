'use client';

import Link from 'next/link';
import { StatusBadge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/page-header';
import { Pagination } from '@/components/ui/pagination';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/states';
import { TBody, THead, Table, Td, Th, Tr } from '@/components/ui/table';
import { useUrlState } from '@/hooks/use-url-state';
import { useAuth } from '@/lib/auth/auth-context';
import { formatRelative } from '@/lib/utils';
import { NO_ACCESS } from '@/features/automations/list/automations-page';
import { useAgents } from '../api';

export function AgentsPage() {
  const { can } = useAuth();
  const url = useUrlState();
  const page = Number(url.get('page', '1')) || 1;
  const allowed = can('ai_agents:read');
  const agents = useAgents(page, allowed);
  if (!allowed) return <ErrorState error={NO_ACCESS} />;
  const canWrite = can('ai_agents:write');

  return (
    <div className="pb-10">
      <PageHeader
        title="AI agents"
        description="Agents answer customers from your knowledge, use tools you allow, and hand over to your team when they should."
        actions={
          <>
            <Link href="/ai-agents/knowledge" className={buttonVariants({ variant: 'secondary' })}>
              Knowledge
            </Link>
            {canWrite ? (
              <Link href="/ai-agents/new" className={buttonVariants({ variant: 'primary' })}>
                New agent
              </Link>
            ) : null}
          </>
        }
      />
      <div className="mt-5 border-y border-rule bg-sheet">
        {agents.isPending ? (
          <SkeletonRows rows={4} />
        ) : agents.isError ? (
          <ErrorState error={agents.error} onRetry={() => void agents.refetch()} />
        ) : agents.data.items.length === 0 ? (
          <EmptyState
            title="No agents yet"
            body="Add your FAQs and policies under Knowledge, then create an agent and try it in the playground before it talks to customers."
            action={
              canWrite ? (
                <Link href="/ai-agents/new" className={buttonVariants({ variant: 'primary', size: 'sm' })}>
                  New agent
                </Link>
              ) : undefined
            }
          />
        ) : (
          <>
            <Table aria-label="AI agents">
              <THead>
                <tr>
                  <Th>Agent</Th>
                  <Th>Status</Th>
                  <Th className="hidden sm:table-cell">Model</Th>
                  <Th className="hidden md:table-cell">Knowledge</Th>
                  <Th className="hidden md:table-cell">Picks up chats</Th>
                  <Th className="hidden lg:table-cell">Updated</Th>
                </tr>
              </THead>
              <TBody>
                {agents.data.items.map((a) => (
                  <Tr key={a.id}>
                    <Td className="max-w-[16rem]">
                      <Link href={`/ai-agents/${a.id}`} className="run-in block truncate hover:text-spot hover:underline">
                        {a.name}
                      </Link>
                      {a.description ? <span className="block truncate text-2xs text-ink-muted">{a.description}</span> : null}
                    </Td>
                    <Td>
                      <StatusBadge status={a.status} />
                    </Td>
                    <Td className="hidden text-ink-soft sm:table-cell">
                      {a.provider} {a.model}
                    </Td>
                    <Td className="hidden tabular-nums md:table-cell">{a.knowledgeSourceIds.length || 'None'}</Td>
                    <Td className="hidden md:table-cell">{a.settings?.autoHandleNewConversations ? 'Yes' : 'No'}</Td>
                    <Td className="hidden tabular-nums text-ink-soft lg:table-cell">{formatRelative(a.updatedAt)}</Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
            <Pagination page={page} pageSize={agents.data.pageSize} total={agents.data.total} onPage={(p) => url.set({ page: p })} />
          </>
        )}
      </div>
    </div>
  );
}
