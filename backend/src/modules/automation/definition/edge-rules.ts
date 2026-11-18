import { WAIT_FOR_REPLY_TIMEOUT_EDGE } from './commerce-node.types';
import { DefinitionIssue, WorkflowEdge, WorkflowNode } from './workflow-definition.types';

function missing(node: WorkflowNode, message: string): DefinitionIssue {
  return { code: 'MISSING_BRANCH', message, nodeId: node.id };
}

// Labeled edges each node type needs so every outcome of the node has somewhere to go.
export function checkRequiredEdges(
  node: WorkflowNode,
  edges: WorkflowEdge[],
  errors: DefinitionIssue[],
): void {
  if (node.type === 'condition') {
    for (const label of ['true', 'false']) {
      if (!edges.some((edge) => edge.when === label)) {
        errors.push(missing(node, `Condition ${node.id} needs an edge with when "${label}"`));
      }
    }
  }
  if (node.type === 'branch') {
    const cases = Array.isArray(node.config.cases) ? (node.config.cases as string[]) : [];
    for (const value of cases) {
      if (!edges.some((edge) => edge.when === value)) {
        errors.push(missing(node, `Branch ${node.id} needs an edge for case "${value}"`));
      }
    }
    if (!edges.some((edge) => edge.when === 'default')) {
      errors.push(missing(node, `Branch ${node.id} needs a default edge`));
    }
  }
  if (node.type === 'wait_for_reply') {
    if (!edges.some((edge) => edge.when === WAIT_FOR_REPLY_TIMEOUT_EDGE)) {
      errors.push(missing(node, `Wait for reply ${node.id} needs an edge with when "timeout"`));
    }
    if (!edges.some((edge) => edge.when === undefined || edge.when === null)) {
      errors.push(missing(node, `Wait for reply ${node.id} needs an unlabeled edge for replies`));
    }
  }
}
