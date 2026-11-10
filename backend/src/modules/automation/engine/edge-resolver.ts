import { WorkflowDefinition, WorkflowEdge } from '../definition/workflow-definition.types';

export const ERROR_EDGE_LABEL = 'error';
export const DEFAULT_EDGE_LABEL = 'default';

// Picks the edge to follow after a node finishes. Labeled results (condition true/false, branch
// cases) must match an edge's "when" exactly, falling back to a "default" edge for branches.
// Unlabeled results take the first edge that is neither an error edge nor a labeled branch edge,
// and finally any non error edge so a single labeled edge still works.
export function resolveNextEdge(
  definition: WorkflowDefinition,
  fromNodeId: string,
  label?: string,
): WorkflowEdge | undefined {
  const candidates = definition.edges.filter((edge) => edge.from === fromNodeId);
  if (candidates.length === 0) {
    return undefined;
  }
  if (label !== undefined) {
    const exact = candidates.find((edge) => edge.when === label);
    if (exact) {
      return exact;
    }
    if (label === ERROR_EDGE_LABEL) {
      return undefined;
    }
    return candidates.find((edge) => edge.when === DEFAULT_EDGE_LABEL);
  }
  const nonError = candidates.filter((edge) => edge.when !== ERROR_EDGE_LABEL);
  return nonError.find((edge) => edge.when === undefined || edge.when === null) ?? nonError[0];
}

export function resolveNextNodeId(
  definition: WorkflowDefinition,
  fromNodeId: string,
  label?: string,
): string | undefined {
  return resolveNextEdge(definition, fromNodeId, label)?.to;
}
