'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { ErrorState, SkeletonRows } from '@/components/ui/states';
import { Switch } from '@/components/ui/switch';
import { describeError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { useToolCatalog, useToolMutations } from '../api';
import type { AgentTool, ToolCatalogEntry } from '../types';
import { ToolConfigSheet } from './tool-config-sheet';

const title = (key: string) => key.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

export function ToolsPanel({ agentId, tools }: { agentId: string; tools: AgentTool[] }) {
  const { can } = useAuth();
  const canWrite = can('ai_agents:write');
  const catalog = useToolCatalog();
  const m = useToolMutations(agentId);
  const [editing, setEditing] = useState<AgentTool | null>(null);
  const [removing, setRemoving] = useState<AgentTool | null>(null);

  if (catalog.isPending) return <SkeletonRows rows={4} />;
  if (catalog.isError) return <ErrorState error={catalog.error} onRetry={() => void catalog.refetch()} />;
  const byKey = new Map(catalog.data.map((e) => [e.key, e]));
  const attached = new Set(tools.map((t) => t.toolKey));
  const available = catalog.data.filter((e) => !attached.has(e.key) && !e.implicit);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      toast.success(ok);
    } catch (e) {
      toast.error(describeError(e));
    }
  };

  const add = (entry: ToolCatalogEntry) => run(() => m.add.mutateAsync({ toolKey: entry.key }), `${title(entry.key)} added`);

  return (
    <div className="grid gap-6">
      <section aria-labelledby="attached" className="grid gap-2">
        <h2 id="attached" className="run-in text-base">
          Tools this agent can use
        </h2>
        <p className="text-sm text-ink-soft">Knowledge search is always on when the agent has knowledge sources.</p>
        {tools.length === 0 ? (
          <p className="border-y border-rule py-4 text-sm text-ink-soft">No tools yet. Add one below so the agent can look up orders, tag contacts or hand over to your team.</p>
        ) : (
          <ul className="divide-y divide-rule border-y border-rule">
            {tools.map((tool) => {
              const entry = byKey.get(tool.toolKey);
              const missing = (entry?.requiredPermissions ?? []).filter((p) => !tool.permissions.includes(p));
              return (
                <li key={tool.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="grid min-w-0 gap-0.5">
                    <p className="text-sm">
                      <span className="run-in">{title(tool.toolKey)}.</span> <span className="text-ink-soft">{tool.description}</span>
                    </p>
                    <div className="flex flex-wrap gap-1">
                      {tool.permissions.map((p) => (
                        <Badge key={p}>{p}</Badge>
                      ))}
                      {tool.hasSecrets ? <Badge tone="spot">secrets stored</Badge> : null}
                      {missing.length ? <Badge tone="critical">missing {missing.join(', ')}</Badge> : null}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Switch
                      aria-label={`${title(tool.toolKey)} enabled`}
                      checked={tool.isEnabled}
                      disabled={!canWrite || m.update.isPending}
                      onCheckedChange={(v) => void run(() => m.update.mutateAsync({ toolId: tool.id, isEnabled: v }), v ? 'Tool enabled' : 'Tool disabled')}
                    />
                    {canWrite && entry ? (
                      <Button size="sm" onClick={() => setEditing(tool)}>
                        Configure
                      </Button>
                    ) : null}
                    {canWrite ? (
                      <Button size="sm" variant="danger" onClick={() => setRemoving(tool)}>
                        Remove
                      </Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      {canWrite && available.length > 0 ? (
        <section aria-labelledby="catalog" className="grid gap-2">
          <h2 id="catalog" className="run-in text-base">
            Add a tool
          </h2>
          <ul className="grid divide-y divide-rule border-y border-rule md:grid-cols-2 md:gap-x-6 md:divide-y-0">
            {available.map((entry) => (
              <li key={entry.key} className="flex items-start justify-between gap-3 py-3 md:border-b md:border-rule">
                <div className="grid gap-0.5">
                  <p className="text-sm">
                    <span className="run-in">{title(entry.key)}.</span> <span className="text-ink-soft">{entry.description}</span>
                  </p>
                  <p className="text-2xs text-ink-muted">
                    {entry.requiredPermissions.length ? `Needs ${entry.requiredPermissions.join(', ')}` : 'Needs no permissions'}
                    {entry.requiresConversation ? '. Works only inside a conversation.' : '.'}
                  </p>
                </div>
                <Button size="sm" onClick={() => void add(entry)} disabled={m.add.isPending} aria-label={`Add ${title(entry.key)}`}>
                  Add
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {editing && byKey.get(editing.toolKey) ? (
        <ToolConfigSheet agentId={agentId} tool={editing} entry={byKey.get(editing.toolKey)!} onClose={() => setEditing(null)} />
      ) : null}
      <ConfirmDialog
        open={!!removing}
        onOpenChange={(o) => !o && setRemoving(null)}
        title="Remove this tool?"
        body="The agent stops using it immediately. Its settings and stored secrets are deleted."
        confirmLabel="Remove tool"
        pending={m.remove.isPending}
        onConfirm={() => void run(() => m.remove.mutateAsync(removing!.id), 'Tool removed').then(() => setRemoving(null))}
      />
    </div>
  );
}
