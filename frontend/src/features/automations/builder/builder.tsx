'use client';

import { getNodesBounds, getViewportForBounds, ReactFlowProvider, useReactFlow } from '@xyflow/react';
import { ArrowLeft, LayoutGrid } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { toast } from 'sonner';
import { StatusBadge } from '@/components/ui/badge';
import { BoxedListing } from '@/components/ui/boxed-listing';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth } from '@/lib/auth/auth-context';
import { cn } from '@/lib/utils';
import { humanize, type WorkflowDetail } from '../types';
import { BuilderActions } from './builder-actions';
import { Canvas } from './canvas';
import { NodePanel } from './node-panel';
import { Palette } from './palette';
import { StepsList } from './steps-list';
import { useBuilder } from './use-builder';

export function AutomationBuilder({ workflow }: { workflow: WorkflowDetail }) {
  return (
    <ReactFlowProvider>
      <BuilderLayout workflow={workflow} />
    </ReactFlowProvider>
  );
}

function BuilderLayout({ workflow }: { workflow: WorkflowDetail }) {
  const { can } = useAuth();
  const canWrite = can('automations:write');
  const readOnly = !canWrite || workflow.status === 'ARCHIVED';
  const builder = useBuilder(workflow);
  const [openId, setOpenId] = useState<string | null>(null);
  const [view, setView] = useState<'canvas' | 'list'>('canvas');
  const open = builder.nodes.find((n) => n.id === openId) ?? null;
  const latest = workflow.versions[0];
  const onOpenNode = useCallback((id: string) => setOpenId(id), []);
  const flow = useReactFlow();
  const tidy = () => {
    // React Flow queues fitView until a later store update, so the viewport is computed here
    // from the laid out bounds instead.
    const moved = builder.relayout();
    const pane = document.querySelector('.react-flow')?.getBoundingClientRect();
    if (!pane || moved.length === 0) return;
    const bounds = getNodesBounds(moved.map((n) => ({ ...n, width: n.measured?.width ?? 208, height: n.measured?.height ?? 90 })));
    void flow.setViewport(getViewportForBounds(bounds, pane.width, pane.height, 0.3, 1, 0.15));
  };

  const leave = (e: React.MouseEvent) => {
    if (builder.dirty && !window.confirm('Leave without saving? Your changes stay in this tab until it is closed.')) e.preventDefault();
  };

  const general = builder.issues?.general ?? [];
  const errorCount = builder.issues ? [...builder.issues.byNode.values()].reduce((n, i) => n + i.errors.length, 0) : 0;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-rule bg-sheet px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <Link href="/automations" onClick={leave} aria-label="Back to automations" className="rounded-control p-1 text-ink-soft hover:bg-paper-sunk hover:text-ink">
            <ArrowLeft className="size-4" />
          </Link>
          <div className="grid min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-lg font-semibold">{workflow.name}</h1>
              <StatusBadge status={workflow.status} />
            </div>
            <p className="text-2xs text-ink-muted">
              {humanize(workflow.triggerType)} trigger
              {latest ? `, version ${latest.version}${latest.id === workflow.activeVersionId ? ' is live' : workflow.activeVersionId ? ' (draft, not live)' : ' (draft)'}` : ''}
              {builder.dirty ? ', unsaved changes kept in this tab' : ''}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/automations/executions?workflowId=${workflow.id}`} className="text-sm text-spot underline-offset-4 hover:underline">
            Runs
          </Link>
          <BuilderActions workflow={workflow} builder={builder} canWrite={canWrite} />
        </div>
      </header>

      {general.length > 0 || (errorCount > 0 && view === 'canvas') ? (
        <div className="grid gap-2 border-b border-rule px-4 py-2">
          {errorCount > 0 ? (
            <p role="status" className="text-sm text-critical">
              {errorCount} {errorCount === 1 ? 'problem' : 'problems'} on the steps boxed below. Open a step to fix it.
            </p>
          ) : null}
          {general.map((i) => (
            <BoxedListing key={i.code + i.message} heading="Workflow problem" tone="warning">
              {i.message}
            </BoxedListing>
          ))}
        </div>
      ) : null}

      <Tabs value={view} onValueChange={(v) => setView(v as 'canvas' | 'list')}>
        <div className="flex items-center justify-between border-b border-rule bg-sheet pr-4">
          <TabsList className="border-b-0 px-4">
            <TabsTrigger value="canvas">Canvas</TabsTrigger>
            <TabsTrigger value="list">Steps list</TabsTrigger>
          </TabsList>
          {view === 'canvas' && !readOnly ? (
            <Button size="sm" variant="ghost" onClick={tidy}>
              <LayoutGrid /> Tidy layout
            </Button>
          ) : null}
        </div>
      </Tabs>

      <div className={cn('grid min-h-0 flex-1', open ? 'lg:grid-cols-[14rem_1fr_24rem]' : 'lg:grid-cols-[14rem_1fr]', 'md:grid-cols-[14rem_1fr]')}>
        <div className="hidden min-h-0 md:grid">
          <Palette builder={builder} onAdded={setOpenId} disabled={readOnly} />
        </div>
        <section aria-label={view === 'canvas' ? 'Workflow canvas' : 'Workflow steps'} className="min-h-0 overflow-auto bg-paper">
          {view === 'canvas' ? (
            <>
              <a href="#steps-list-switch" className="sr-only focus:not-sr-only" onClick={(e) => { e.preventDefault(); setView('list'); }}>
                Switch to the steps list
              </a>
              <Canvas builder={builder} readOnly={readOnly} onOpenNode={onOpenNode} />
            </>
          ) : (
            <StepsList nodes={builder.nodes} edges={builder.edges} issues={builder.issues?.byNode ?? null} onOpen={onOpenNode} />
          )}
        </section>
        {open ? (
          <div className="fixed inset-y-0 right-0 z-30 flex w-full max-w-md flex-col shadow-pop lg:static lg:max-w-none lg:shadow-none">
            <NodePanel
              key={open.id}
              node={open}
              issues={builder.issues?.byNode.get(open.id)}
              readOnly={readOnly}
              onChange={(patch) => builder.updateNode(open.id, patch)}
              onDelete={() => {
                const snapshot = { nodes: builder.nodes, edges: builder.edges };
                toast('Step deleted', { action: { label: 'Undo', onClick: () => { builder.setNodes(snapshot.nodes); builder.setEdges(snapshot.edges); } } });
                builder.setNodes((ns) => ns.filter((n) => n.id !== open.id));
                builder.setEdges((es) => es.filter((e) => e.source !== open.id && e.target !== open.id));
                setOpenId(null);
              }}
              onClose={() => setOpenId(null)}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}
