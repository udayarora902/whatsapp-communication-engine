'use client';

import { useReactFlow } from '@xyflow/react';
import { COLUMN_GAP, type StepNode, type TransitEdge } from '../graph';
import { NODE_META, PALETTE_GROUPS } from '../node-catalog';
import { NODE_TYPES, type NodeType } from '../types';
import { DRAG_MIME, makeNode } from './canvas';
import type { Builder } from './use-builder';

// Every node type the backend supports except the trigger, which each workflow has exactly once.
// Click adds the step beside the selected one (keyboard friendly); dragging drops it where released.
export function Palette({ builder, onAdded, disabled }: { builder: Builder; onAdded: (id: string) => void; disabled: boolean }) {
  const flow = useReactFlow<StepNode, TransitEdge>();

  const add = (type: NodeType) => {
    const nodes = flow.getNodes();
    const anchor = nodes.find((n) => n.selected) ?? nodes[nodes.length - 1];
    const position = anchor
      ? { x: anchor.position.x + COLUMN_GAP, y: anchor.position.y + 24 }
      : flow.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
    const node = makeNode(type, position, new Set(nodes.map((n) => n.id)));
    builder.setNodes((current) => [...current.map((n) => ({ ...n, selected: false })), { ...node, selected: true }]);
    onAdded(node.id);
    // Bring the new step into view at the current zoom so it can be wired up straight away.
    void flow.setCenter(position.x + 104, position.y + 48, { zoom: flow.getZoom() });
  };

  return (
    <nav aria-label="Steps you can add" className="grid content-start gap-4 overflow-y-auto border-r border-rule bg-sheet px-3 py-4">
      {PALETTE_GROUPS.map((group) => (
        <section key={group} aria-labelledby={`palette-${group}`} className="grid gap-1">
          <h3 id={`palette-${group}`} className="label-caps px-1">
            {group}
          </h3>
          {NODE_TYPES.filter((t) => t !== 'trigger' && NODE_META[t].group === group).map((type) => (
            <button
              key={type}
              type="button"
              draggable={!disabled}
              disabled={disabled}
              onDragStart={(e) => {
                e.dataTransfer.setData(DRAG_MIME, type);
                e.dataTransfer.effectAllowed = 'move';
              }}
              onClick={() => add(type)}
              className="grid cursor-grab rounded-control px-2 py-1.5 text-left transition-colors duration-150 hover:bg-paper-sunk disabled:cursor-not-allowed disabled:opacity-50"
              aria-label={`Add ${NODE_META[type].label}`}
            >
              <span className="text-sm font-medium text-ink">{NODE_META[type].label}</span>
              <span className="text-2xs text-ink-muted">{NODE_META[type].description}</span>
            </button>
          ))}
        </section>
      ))}
    </nav>
  );
}
