'use client';

import { Button } from '@/components/ui/button';
import { readingOrder, type StepNode, type TransitEdge } from '../graph';
import { NEXT, NODE_META, nodeSummary } from '../node-catalog';
import type { NodeIssues } from './use-builder';

// The same workflow as a plain ordered list: readable by screen readers and on small screens, and
// every step can be opened for editing without touching the canvas.
export function StepsList({
  nodes,
  edges,
  issues,
  onOpen,
}: {
  nodes: StepNode[];
  edges: TransitEdge[];
  issues: Map<string, NodeIssues> | null;
  onOpen: (id: string) => void;
}) {
  const ordered = readingOrder(nodes, edges);
  const nameOf = (id: string) => {
    const n = nodes.find((x) => x.id === id);
    return n ? n.data.name || NODE_META[n.data.type].label : id;
  };
  return (
    <ol aria-label="Workflow steps" className="mx-auto grid max-w-3xl gap-0 divide-y divide-rule px-4 py-4 sm:px-6">
      {ordered.map((node, i) => {
        const found = issues?.get(node.id);
        const out = edges.filter((e) => e.source === node.id);
        const summary = nodeSummary({ id: node.id, type: node.data.type, name: node.data.name, config: node.data.config });
        return (
          <li key={node.id} className={found?.errors.length ? 'my-2 border-2 border-critical bg-critical-tint/60 px-3 py-2' : 'py-3'}>
            <div className="flex items-start justify-between gap-3">
              <div className="grid min-w-0 gap-0.5">
                <span className="label-caps">
                  {i + 1}. {NODE_META[node.data.type].label}
                </span>
                <span className="run-in text-base">{node.data.name || NODE_META[node.data.type].label}</span>
                {summary ? <span className="truncate text-sm text-ink-soft">{summary}</span> : null}
              </div>
              <Button size="sm" onClick={() => onOpen(node.id)} aria-label={`Edit ${node.data.name || NODE_META[node.data.type].label}`}>
                Edit
              </Button>
            </div>
            {out.length > 0 ? (
              <ul className="mt-1.5 grid gap-0.5 text-sm text-ink-soft">
                {out.map((e) => (
                  <li key={e.id}>
                    <span className="font-medium text-ink">{(e.sourceHandle ?? NEXT) === NEXT ? 'Then' : `If ${e.data?.when}`}</span> go to {nameOf(e.target)}
                  </li>
                ))}
              </ul>
            ) : node.data.type !== 'end' ? (
              <p className="mt-1.5 text-sm text-critical">Not connected to a next step.</p>
            ) : null}
            {found?.errors.length ? (
              <ul className="mt-1.5 grid gap-0.5 text-sm text-critical">
                {found.errors.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            ) : null}
            {found?.warnings.map((m) => (
              <p key={m} className="mt-1 text-sm text-[oklch(0.45_0.11_65)]">{m}</p>
            ))}
          </li>
        );
      })}
    </ol>
  );
}
