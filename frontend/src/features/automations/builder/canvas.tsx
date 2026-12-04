'use client';

import '@xyflow/react/dist/style.css';
import { Background, BackgroundVariant, Controls, ReactFlow, useReactFlow, type Connection } from '@xyflow/react';
import { useCallback, useMemo, type DragEvent, type KeyboardEvent } from 'react';
import { toast } from 'sonner';
import { edgeId, newNodeId, type StepNode, type TransitEdge as TransitEdgeType } from '../graph';
import { NODE_META, NEXT, whenForHandle } from '../node-catalog';
import type { NodeType } from '../types';
import { CanvasUiContext, FlowNode } from './flow-node';
import { TransitEdge } from './transit-edge';
import type { Builder } from './use-builder';

const nodeTypes = { step: FlowNode };
const edgeTypes = { transit: TransitEdge };
export const DRAG_MIME = 'application/x-whatsapp-communication-engine-node';

export function makeNode(type: NodeType, position: { x: number; y: number }, taken: Set<string>): StepNode {
  return {
    id: newNodeId(type, taken),
    type: 'step',
    position,
    deletable: type !== 'trigger',
    data: { type, name: NODE_META[type].label, config: NODE_META[type].defaults() },
  };
}

export function Canvas({ builder, readOnly, onOpenNode }: { builder: Builder; readOnly: boolean; onOpenNode: (id: string) => void }) {
  const { nodes, edges, setNodes, setEdges, onNodesChange, onEdgesChange, issues } = builder;
  const flow = useReactFlow<StepNode, TransitEdgeType>();

  // One outcome leads to one place: connecting a handle that is already wired replaces its edge.
  const onConnect = useCallback(
    (c: Connection) => {
      if (!c.source || !c.target || c.source === c.target) return;
      const handle = c.sourceHandle ?? NEXT;
      const when = whenForHandle(handle);
      setEdges((current) => [
        ...current.filter((e) => !(e.source === c.source && (e.sourceHandle ?? NEXT) === handle)),
        { id: edgeId(c.source, handle, c.target), source: c.source, target: c.target, sourceHandle: handle, type: 'transit', label: when, data: { when } },
      ]);
    },
    [setEdges],
  );

  // Deletion is immediate and reversible from the toast, rather than a confirmation per key press.
  const onBeforeDelete = useCallback(
    async ({ nodes: gone }: { nodes: StepNode[]; edges: TransitEdgeType[] }) => {
      if (readOnly || gone.some((n) => n.data.type === 'trigger')) return false;
      const snapshot = { nodes: flow.getNodes(), edges: flow.getEdges() };
      const what = gone.length > 0 ? `${gone.length === 1 ? 'Step' : `${gone.length} steps`} deleted` : 'Connection deleted';
      toast(what, {
        action: {
          label: 'Undo',
          onClick: () => {
            setNodes(snapshot.nodes);
            setEdges(snapshot.edges);
          },
        },
      });
      return true;
    },
    [flow, readOnly, setNodes, setEdges],
  );

  const onDrop = useCallback(
    (e: DragEvent) => {
      const type = e.dataTransfer.getData(DRAG_MIME) as NodeType;
      if (!type || !(type in NODE_META) || readOnly) return;
      e.preventDefault();
      const position = flow.screenToFlowPosition({ x: e.clientX, y: e.clientY });
      setNodes((current) => [...current, makeNode(type, position, new Set(current.map((n) => n.id)))]);
    },
    [flow, readOnly, setNodes],
  );

  // Nodes are focusable by Tab; Enter on a focused node opens its settings panel.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Enter') return;
    const el = (e.target as HTMLElement).closest('.react-flow__node');
    const id = el?.getAttribute('data-id');
    if (id) {
      e.preventDefault();
      onOpenNode(id);
    }
  };

  const ui = useMemo(() => ({ issues: issues?.byNode ?? null, openNode: onOpenNode }), [issues, onOpenNode]);

  return (
    <CanvasUiContext.Provider value={ui}>
      <div className="h-full min-h-0 w-full" onKeyDown={onKeyDown} onDragOver={(e) => e.preventDefault()} onDrop={onDrop}>
        <ReactFlow<StepNode, TransitEdgeType>
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onBeforeDelete={onBeforeDelete}
          onNodeClick={(_, node) => onOpenNode(node.id)}
          deleteKeyCode={readOnly ? null : ['Delete', 'Backspace']}
          nodesConnectable={!readOnly}
          // Reconnect anchors sit on top of wired handles and would swallow a new drag; connecting
          // from a wired handle already replaces its edge.
          edgesReconnectable={false}
          nodesDraggable={!readOnly}
          fitView
          fitViewOptions={{ padding: 0.25, maxZoom: 1 }}
          minZoom={0.3}
          snapToGrid
          snapGrid={[8, 8]}
          proOptions={{ hideAttribution: true }}
          ariaLabelConfig={{ 'node.a11yDescription.default': 'Press Enter to edit this step, Delete to remove it, arrow keys to move it.' }}
        >
          <Background variant={BackgroundVariant.Lines} gap={48} color="var(--color-rule)" />
          <Controls showInteractive={false} position="bottom-left" />
        </ReactFlow>
      </div>
    </CanvasUiContext.Provider>
  );
}
