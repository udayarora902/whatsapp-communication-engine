'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { ErrorState, Skeleton } from '@/components/ui/states';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { describeError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { NO_ACCESS } from '@/features/automations/list/automations-page';
import { useAgent, useAgentStatus, useDeleteAgent } from '../api';
import { AgentForm } from '../editor/agent-form';
import { Playground } from '../playground/playground';
import { RunsPanel } from '../runs/runs-panel';
import { ToolsPanel } from '../tools/tools-panel';

export function AgentPage({ id }: { id: string }) {
  const { can } = useAuth();
  const router = useRouter();
  const agent = useAgent(id);
  const status = useAgentStatus(id);
  const remove = useDeleteAgent(id);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [tab, setTab] = useState('configure');
  const canWrite = can('ai_agents:write');

  if (!can('ai_agents:read')) return <ErrorState error={NO_ACCESS} />;
  if (agent.isPending) {
    return (
      <div className="grid gap-3 p-6" role="status" aria-label="Loading agent">
        <Skeleton className="h-7 w-64" />
        <Skeleton className="h-10 w-96" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }
  if (agent.isError) return <ErrorState error={agent.error} onRetry={() => void agent.refetch()} />;
  const a = agent.data;

  const setStatus = async (action: 'activate' | 'pause') => {
    try {
      await status.mutateAsync(action);
      toast.success(action === 'activate' ? 'Active. It now answers on its channels.' : 'Paused. Conversations go to your team.');
    } catch (e) {
      toast.error(describeError(e));
    }
  };

  return (
    <div className="pb-6">
      <header className="flex flex-wrap items-end justify-between gap-3 border-b border-rule px-4 pb-4 pt-6 sm:px-6">
        <div className="grid gap-1">
          <Link href="/ai-agents" className="text-sm text-spot underline-offset-4 hover:underline">
            AI agents
          </Link>
          <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
            {a.name} <StatusBadge status={a.status} />
          </h1>
          <p className="text-sm text-ink-soft">
            {a.provider} {a.model}. {a.knowledgeSourceIds.length} knowledge {a.knowledgeSourceIds.length === 1 ? 'source' : 'sources'}, {a.tools.length}{' '}
            {a.tools.length === 1 ? 'tool' : 'tools'}.
          </p>
        </div>
        {canWrite ? (
          <div className="flex gap-2">
            {a.status === 'ACTIVE' ? (
              <Button onClick={() => void setStatus('pause')} loading={status.isPending}>
                Pause
              </Button>
            ) : (
              <Button variant="primary" onClick={() => void setStatus('activate')} loading={status.isPending}>
                Activate
              </Button>
            )}
            <Button variant="danger" onClick={() => setConfirmDelete(true)}>
              Delete
            </Button>
          </div>
        ) : null}
      </header>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="px-4 sm:px-6">
          <TabsTrigger value="configure">Configure</TabsTrigger>
          <TabsTrigger value="tools">Tools</TabsTrigger>
          <TabsTrigger value="playground" className="xl:hidden">
            Playground
          </TabsTrigger>
          <TabsTrigger value="runs">Runs and results</TabsTrigger>
        </TabsList>
        <TabsContent value="configure" className="px-4 pt-2 sm:px-6">
          <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_26rem]">
            <AgentForm key={a.id} agent={a} onSaved={() => undefined} />
            <div className="hidden xl:block">
              <div className="sticky top-4 grid h-[calc(100dvh-15rem)] min-h-[24rem]">
                <Playground agentId={a.id} canWrite={canWrite} />
              </div>
            </div>
          </div>
        </TabsContent>
        <TabsContent value="tools" className="px-4 pt-5 sm:px-6">
          <ToolsPanel agentId={a.id} tools={a.tools} />
        </TabsContent>
        <TabsContent value="playground" className="grid h-[70dvh] px-4 pt-5 sm:px-6">
          <Playground agentId={a.id} canWrite={canWrite} />
        </TabsContent>
        <TabsContent value="runs" className="px-4 pt-5 sm:px-6">
          <RunsPanel agentId={a.id} />
        </TabsContent>
      </Tabs>
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${a.name}?`}
        body="It stops answering immediately and automations that call it will fail. Past runs stay in reports."
        confirmLabel="Delete agent"
        pending={remove.isPending}
        onConfirm={async () => {
          try {
            await remove.mutateAsync();
            toast.success('Agent deleted');
            router.push('/ai-agents');
          } catch (e) {
            toast.error(describeError(e));
            setConfirmDelete(false);
          }
        }}
      />
    </div>
  );
}
