import type { Edge, Node } from '@xyflow/react';
import { handleForWhen, NEXT, nodeOutputs } from './node-catalog';
import type { NodeConfig, NodeType, WorkflowDefinition, WorkflowEdge } from './types';

export interface StepData extends Record<string, unknown> {
  type: NodeType;
  name?: string;
  config: NodeConfig;
}
export type StepNode = Node<StepData, 'step'>;
export interface TransitData extends Record<string, unknown> {
  when?: string;
}
export type TransitEdge = Edge<TransitData, 'transit'>;

export const COLUMN_GAP = 280;
export const ROW_GAP = 132;

export function newNodeId(type: NodeType, taken: Set<string>): string {
  for (;;) {
    const id = `${type}_${Math.random().toString(36).slice(2, 6)}`;
    if (!taken.has(id)) return id;
  }
}

export function edgeId(source: string, handle: string, target: string): string {
  // Edge ids must match /^[A-Za-z0-9_-]{1,64}$/ on the backend.
  const raw = `e_${source}_${handle}_${target}`.replace(/[^A-Za-z0-9_-]/g, '-');
  return raw.length <= 64 ? raw : `e_${Math.random().toString(36).slice(2, 12)}`;
}

function stripUi(config: NodeConfig): NodeConfig {
  const { ui: _ui, ...rest } = config;
  void _ui;
  return rest;
}

// Lays the graph out left to right in columns by longest path from the trigger, which keeps every
// connector moving forward so orthogonal routing never has to double back.
export function autoLayout(def: WorkflowDefinition): Map<string, { x: number; y: number }> {
  const rank = new Map<string, number>([[def.entryNodeId, 0]]);
  const order: string[] = [def.entryNodeId];
  const outgoing = (id: string) => def.edges.filter((e) => e.from === id);
  // Breadth first with a visit cap per node; loops stop growing ranks after the cap.
  const visits = new Map<string, number>();
  for (let i = 0; i < order.length; i += 1) {
    const id = order[i] as string;
    for (const edge of outgoing(id)) {
      const next = (rank.get(id) ?? 0) + 1;
      const seen = visits.get(edge.to) ?? 0;
      if ((rank.get(edge.to) ?? -1) < next && seen < def.nodes.length) {
        rank.set(edge.to, next);
        visits.set(edge.to, seen + 1);
        order.push(edge.to);
      }
    }
  }
  let orphanRank = Math.max(0, ...rank.values()) + 1;
  for (const node of def.nodes) if (!rank.has(node.id)) rank.set(node.id, orphanRank++);
  const columns = new Map<number, string[]>();
  const placed = new Set<string>();
  for (const id of [...order, ...def.nodes.map((n) => n.id)]) {
    if (placed.has(id) || !def.nodes.some((n) => n.id === id)) continue;
    placed.add(id);
    const r = rank.get(id) ?? 0;
    columns.set(r, [...(columns.get(r) ?? []), id]);
  }
  const positions = new Map<string, { x: number; y: number }>();
  for (const [r, ids] of columns) {
    const offset = ((ids.length - 1) * ROW_GAP) / 2;
    ids.forEach((id, i) => positions.set(id, { x: r * COLUMN_GAP, y: i * ROW_GAP - offset }));
  }
  return positions;
}

export function toFlow(def: WorkflowDefinition, forceLayout = false): { nodes: StepNode[]; edges: TransitEdge[] } {
  const missing = def.nodes.some((n) => !isPosition(n.config.ui));
  const layout = forceLayout || missing ? autoLayout(def) : null;
  const nodes: StepNode[] = def.nodes.map((n) => ({
    id: n.id,
    type: 'step',
    position: layout?.get(n.id) ?? (n.config.ui as { x: number; y: number }),
    deletable: n.type !== 'trigger',
    ariaLabel: `${n.name ?? n.type} step`,
    data: { type: n.type, name: n.name, config: stripUi(n.config) },
  }));
  const edges: TransitEdge[] = def.edges.map((e) => toFlowEdge(e));
  return { nodes, edges };
}

export function toFlowEdge(e: WorkflowEdge): TransitEdge {
  return {
    id: e.id,
    source: e.from,
    target: e.to,
    sourceHandle: handleForWhen(e.when),
    type: 'transit',
    label: e.label ?? (e.when === undefined ? undefined : e.when),
    data: { when: e.when },
  };
}

function isPosition(value: unknown): value is { x: number; y: number } {
  const v = value as { x?: unknown; y?: unknown } | undefined;
  return typeof v?.x === 'number' && typeof v?.y === 'number';
}

export function toDefinition(nodes: StepNode[], edges: TransitEdge[]): WorkflowDefinition {
  const trigger = nodes.find((n) => n.data.type === 'trigger');
  return {
    entryNodeId: trigger?.id ?? '',
    nodes: nodes.map((n) => ({
      id: n.id,
      type: n.data.type,
      ...(n.data.name ? { name: n.data.name } : {}),
      config: { ...n.data.config, ui: { x: Math.round(n.position.x), y: Math.round(n.position.y) } },
    })),
    edges: edges.map((e) => ({
      id: e.id,
      from: e.source,
      to: e.target,
      ...(e.data?.when !== undefined ? { when: e.data.when } : {}),
    })),
  };
}

// Drops edges whose source handle no longer exists, for example after a branch case is renamed.
export function pruneEdges(nodes: StepNode[], edges: TransitEdge[]): TransitEdge[] {
  const handles = new Map(nodes.map((n) => [n.id, new Set(nodeOutputs(n.data).map((o) => o.handle))]));
  const ids = new Set(nodes.map((n) => n.id));
  return edges.filter((e) => ids.has(e.target) && handles.get(e.source)?.has(e.sourceHandle ?? NEXT));
}

// The steps in reading order (breadth first from the trigger) for the list view.
export function readingOrder(nodes: StepNode[], edges: TransitEdge[]): StepNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const start = nodes.find((n) => n.data.type === 'trigger');
  const out: StepNode[] = [];
  const seen = new Set<string>();
  const queue = start ? [start.id] : [];
  while (queue.length) {
    const id = queue.shift() as string;
    if (seen.has(id)) continue;
    seen.add(id);
    const node = byId.get(id);
    if (node) out.push(node);
    for (const e of edges) if (e.source === id) queue.push(e.target);
  }
  for (const n of nodes) if (!seen.has(n.id)) out.push(n);
  return out;
}

export function starterDefinition(triggerType: string, config: NodeConfig = {}): WorkflowDefinition {
  return {
    entryNodeId: 'trigger',
    nodes: [
      { id: 'trigger', type: 'trigger', name: 'Trigger', config: { ...config, type: triggerType } },
      { id: 'end', type: 'end', name: 'End', config: {} },
    ],
    edges: [{ id: 'e_trigger_end', from: 'trigger', to: 'end' }],
  };
}

export function sameDefinition(a: WorkflowDefinition, b: WorkflowDefinition): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
