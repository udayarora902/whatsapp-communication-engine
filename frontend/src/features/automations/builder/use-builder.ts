'use client';

import { useEdgesState, useNodesState } from '@xyflow/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { autoLayout, pruneEdges, sameDefinition, toDefinition, toFlow, type StepNode, type TransitEdge } from '../graph';
import type { DefinitionIssue, NodeConfig, WorkflowDefinition, WorkflowDetail } from '../types';

interface StoredDraft {
  baseVersionId: string;
  definition: WorkflowDefinition;
  savedAt: number;
}

const draftKey = (id: string) => `wce.automation.draft.${id}`;

function readDraft(id: string): StoredDraft | null {
  try {
    const raw = window.sessionStorage.getItem(draftKey(id));
    return raw ? (JSON.parse(raw) as StoredDraft) : null;
  } catch {
    return null;
  }
}

function writeDraft(id: string, draft: StoredDraft | null): void {
  try {
    if (draft) window.sessionStorage.setItem(draftKey(id), JSON.stringify(draft));
    else window.sessionStorage.removeItem(draftKey(id));
  } catch {
    // Storage full or disabled: autosave is a convenience, the server copy is the record.
  }
}

export interface NodeIssues {
  errors: string[];
  warnings: string[];
}

// Owns the working copy of one workflow: React Flow state, dirty tracking against the latest saved
// version, the session draft that survives an accidental reload, and validation results.
export function useBuilder(workflow: WorkflowDetail) {
  const latest = workflow.versions[0] ?? workflow.activeVersion;
  const baseVersionId = latest?.id ?? '';
  const initial = useMemo(() => (latest ? toFlow(latest.definition) : { nodes: [], edges: [] }), [latest]);
  // The saved copy in the same normalised form as the working copy, so a pristine load is clean.
  const [base, setBase] = useState<WorkflowDefinition>(() => toDefinition(initial.nodes, initial.edges));
  const [nodes, setNodes, onNodesChange] = useNodesState<StepNode>(initial.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<TransitEdge>(initial.edges);
  const [issues, setIssues] = useState<{ byNode: Map<string, NodeIssues>; general: DefinitionIssue[] } | null>(null);
  const restored = useRef(false);

  const load = useCallback(
    (def: WorkflowDefinition) => {
      const flow = toFlow(def);
      setNodes(flow.nodes);
      setEdges(flow.edges);
    },
    [setNodes, setEdges],
  );

  // Offer the session draft once, only when it was based on the version still current.
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    const draft = readDraft(workflow.id);
    if (!draft) return;
    if (draft.baseVersionId !== baseVersionId) {
      writeDraft(workflow.id, null);
      return;
    }
    load(draft.definition);
    toast('Restored your unsaved changes from this tab', {
      action: { label: 'Discard', onClick: () => { writeDraft(workflow.id, null); load(base); } },
    });
  }, [workflow.id, baseVersionId, load, base]);

  const definition = useMemo(() => toDefinition(nodes, edges), [nodes, edges]);
  const dirty = !sameDefinition(definition, base);

  useEffect(() => {
    const t = window.setTimeout(() => writeDraft(workflow.id, dirty ? { baseVersionId, definition, savedAt: Date.now() } : null), 400);
    return () => window.clearTimeout(t);
  }, [workflow.id, baseVersionId, definition, dirty]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const updateNode = useCallback(
    (id: string, patch: { name?: string; config?: NodeConfig }) => {
      const next = nodes.map((n) =>
        n.id === id ? { ...n, data: { ...n.data, ...(patch.name !== undefined ? { name: patch.name } : {}), ...(patch.config ? { config: patch.config } : {}) } } : n,
      );
      setNodes(next);
      // Renamed branch cases or a removed reply path leave edges without a handle.
      setEdges((es) => pruneEdges(next, es));
    },
    [nodes, setNodes, setEdges],
  );

  const applyIssues = useCallback((result: { errors: DefinitionIssue[]; warnings: DefinitionIssue[] } | null) => {
    if (!result) return setIssues(null);
    const byNode = new Map<string, NodeIssues>();
    const general: DefinitionIssue[] = [];
    const push = (issue: DefinitionIssue, kind: keyof NodeIssues) => {
      if (!issue.nodeId) return general.push(issue);
      const entry = byNode.get(issue.nodeId) ?? { errors: [], warnings: [] };
      // "Node send_x: channelId must be a UUID" reads better on the node without the prefix.
      entry[kind].push(issue.message.replace(new RegExp(`^Node ${issue.nodeId}: `), ''));
      byNode.set(issue.nodeId, entry);
    };
    result.errors.forEach((i) => push(i, 'errors'));
    result.warnings.forEach((i) => push(i, 'warnings'));
    setIssues({ byNode, general });
  }, []);

  const markSaved = useCallback(
    (def: WorkflowDefinition) => {
      setBase(def);
      writeDraft(workflow.id, null);
    },
    [workflow.id],
  );

  return {
    nodes,
    edges,
    setNodes,
    setEdges,
    onNodesChange,
    onEdgesChange,
    definition,
    dirty,
    issues,
    applyIssues,
    updateNode,
    markSaved,
    // Moves the existing nodes instead of rebuilding them, so React Flow keeps their measured size
    // and fitView can run straight after.
    relayout: (): StepNode[] => {
      const positions = autoLayout(definition);
      const moved = nodes.map((n) => ({ ...n, position: positions.get(n.id) ?? n.position }));
      setNodes(moved);
      return moved;
    },
  };
}

export type Builder = ReturnType<typeof useBuilder>;
