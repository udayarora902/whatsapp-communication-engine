'use client';

import { Handle, Position, type NodeProps } from '@xyflow/react';
import { createContext, memo, useContext } from 'react';
import { cn } from '@/lib/utils';
import type { StepNode } from '../graph';
import { NEXT, NODE_META, nodeOutputs, nodeSummary } from '../node-catalog';
import type { NodeIssues } from './use-builder';

export interface CanvasUi {
  issues: Map<string, NodeIssues> | null;
  openNode: (id: string) => void;
}
export const CanvasUiContext = createContext<CanvasUi>({ issues: null, openNode: () => undefined });

// Condition and branch nodes are where paths split, drawn like interchanges on a transit map:
// a ring on every outgoing line instead of a plain dot.
const JUNCTIONS = new Set(['condition', 'branch', 'wait_for_reply']);

export const FlowNode = memo(function FlowNode({ id, data, selected }: NodeProps<StepNode>) {
  const { issues, openNode } = useContext(CanvasUiContext);
  const meta = NODE_META[data.type];
  const found = issues?.get(id);
  const broken = (found?.errors.length ?? 0) > 0;
  const outputs = nodeOutputs(data);
  // The plain "next" path leaves from the body; only named outcomes get a labelled row.
  const main = outputs.find((o) => o.handle === NEXT && !o.label);
  const rows = outputs.filter((o) => o !== main);
  const junction = JUNCTIONS.has(data.type);
  const summary = nodeSummary({ id, type: data.type, name: data.name, config: data.config });

  return (
    <div
      onDoubleClick={() => openNode(id)}
      data-testid={`node-${id}`}
      data-node-type={data.type}
      className={cn(
        'relative w-[208px] bg-sheet text-left',
        // An invalid step needs a person, so it alone gets the boxed classified treatment.
        broken ? 'border-2 border-critical bg-critical-tint/60' : 'border border-rule-strong',
        selected && !broken && 'border-spot ring-2 ring-spot/25',
        selected && broken && 'ring-2 ring-critical/25',
        data.type === 'trigger' && !broken && 'border-l-4 border-l-ink',
      )}
    >
      {data.type !== 'trigger' ? (
        <Handle type="target" position={Position.Left} className="!size-2.5 !rounded-none !border !border-ink !bg-sheet" aria-label="Incoming" />
      ) : null}
      <div className="relative grid gap-0.5 px-3 py-2">
        {main ? (
          <Handle type="source" id={NEXT} position={Position.Right} aria-label="next path" data-testid={`handle-${id}-${NEXT}`} className="!right-[-6px] !size-2.5 !rounded-none !border-0 !bg-ink" />
        ) : null}
        <div className="flex items-baseline justify-between gap-2">
          <span className={cn('label-caps', broken && 'text-critical')}>{broken ? 'Needs fixing' : meta.label}</span>
          {found?.warnings.length ? <span className="text-2xs font-medium text-[oklch(0.45_0.11_65)]">{found.warnings.length} warning</span> : null}
        </div>
        <p className="run-in truncate text-sm text-ink">{data.name || meta.label}</p>
        {summary ? <p className="truncate text-2xs text-ink-muted">{summary}</p> : null}
        {broken ? (
          <ul className="mt-1 grid gap-0.5 text-2xs text-critical" data-testid="node-errors">
            {found!.errors.slice(0, 3).map((m) => (
              <li key={m} className="leading-snug">{m}</li>
            ))}
            {found!.errors.length > 3 ? <li>and {found!.errors.length - 3} more</li> : null}
          </ul>
        ) : null}
      </div>
      {rows.length > 0 ? (
        <div className="grid border-t border-rule">
          {rows.map((o) => (
            <div key={o.handle} className="relative flex h-6 items-center justify-end pr-3">
              {o.label ? (
                <span className={cn('text-2xs font-medium', o.tone === 'error' ? 'text-critical' : o.tone === 'muted' ? 'text-ink-muted' : 'text-ink-soft')}>
                  {o.label}
                </span>
              ) : null}
              <Handle
                type="source"
                id={o.handle}
                position={Position.Right}
                aria-label={`${o.label || 'next'} path`}
                data-testid={`handle-${id}-${o.handle}`}
                className={cn(
                  '!right-[-6px]',
                  junction
                    ? '!size-3 !rounded-full !border-2 !border-ink !bg-sheet'
                    : o.tone === 'error'
                      ? '!size-2.5 !rounded-none !border-0 !bg-critical'
                      : '!size-2.5 !rounded-none !border-0 !bg-ink',
                )}
              />
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
});
