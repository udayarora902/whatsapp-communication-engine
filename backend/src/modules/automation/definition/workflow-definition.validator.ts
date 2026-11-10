import { validateNodeConfig } from './node-config.validator';
import {
  DefinitionIssue,
  DefinitionValidationResult,
  MAX_NODES,
  WorkflowDefinition,
  WorkflowEdge,
  WorkflowNode,
  isNodeType,
} from './workflow-definition.types';

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Shape checks that must pass before the graph can be analysed. Returns null when the shape is fine.
function validateShape(input: unknown, errors: DefinitionIssue[]): WorkflowDefinition | null {
  if (!isObject(input)) {
    errors.push({ code: 'INVALID_SHAPE', message: 'definition must be an object' });
    return null;
  }
  const { nodes, edges, entryNodeId } = input;
  if (!Array.isArray(nodes) || nodes.length === 0) {
    errors.push({ code: 'INVALID_SHAPE', message: 'definition.nodes must be a non empty array' });
  }
  if (!Array.isArray(edges)) {
    errors.push({ code: 'INVALID_SHAPE', message: 'definition.edges must be an array' });
  }
  if (typeof entryNodeId !== 'string' || entryNodeId.length === 0) {
    errors.push({ code: 'INVALID_SHAPE', message: 'definition.entryNodeId is required' });
  }
  if (errors.length > 0) {
    return null;
  }
  const typedNodes = nodes as unknown[];
  if (typedNodes.length > MAX_NODES) {
    errors.push({
      code: 'TOO_MANY_NODES',
      message: `A workflow may have at most ${MAX_NODES} nodes`,
    });
    return null;
  }
  typedNodes.forEach((node, index) => {
    if (!isObject(node)) {
      errors.push({ code: 'INVALID_NODE', message: `nodes[${index}] must be an object` });
      return;
    }
    if (typeof node.id !== 'string' || !ID_PATTERN.test(node.id)) {
      errors.push({ code: 'INVALID_NODE', message: `nodes[${index}].id must match ${ID_PATTERN}` });
    }
    if (!isNodeType(node.type)) {
      errors.push({
        code: 'INVALID_NODE',
        message: `nodes[${index}].type is not a supported node type`,
        nodeId: String(node.id),
      });
    }
    if (!isObject(node.config)) {
      errors.push({
        code: 'INVALID_NODE',
        message: `nodes[${index}].config must be an object`,
        nodeId: String(node.id),
      });
    }
  });
  (edges as unknown[]).forEach((edge, index) => {
    if (
      !isObject(edge) ||
      typeof edge.id !== 'string' ||
      typeof edge.from !== 'string' ||
      typeof edge.to !== 'string'
    ) {
      errors.push({
        code: 'INVALID_EDGE',
        message: `edges[${index}] must have string id, from and to`,
      });
    } else if (edge.when !== undefined && typeof edge.when !== 'string') {
      errors.push({
        code: 'INVALID_EDGE',
        message: `edges[${index}].when must be a string`,
        edgeId: edge.id,
      });
    }
  });
  return errors.length === 0 ? (input as unknown as WorkflowDefinition) : null;
}

function outgoing(def: WorkflowDefinition, nodeId: string): WorkflowEdge[] {
  return def.edges.filter((edge) => edge.from === nodeId);
}

function checkGraph(
  def: WorkflowDefinition,
  errors: DefinitionIssue[],
  warnings: DefinitionIssue[],
): void {
  const byId = new Map<string, WorkflowNode>();
  for (const node of def.nodes) {
    if (byId.has(node.id)) {
      errors.push({
        code: 'DUPLICATE_NODE_ID',
        message: `Node id ${node.id} is used more than once`,
        nodeId: node.id,
      });
    }
    byId.set(node.id, node);
  }
  const edgeIds = new Set<string>();
  for (const edge of def.edges) {
    if (edgeIds.has(edge.id)) {
      errors.push({
        code: 'DUPLICATE_EDGE_ID',
        message: `Edge id ${edge.id} is used more than once`,
        edgeId: edge.id,
      });
    }
    edgeIds.add(edge.id);
    if (!byId.has(edge.from)) {
      errors.push({
        code: 'DANGLING_EDGE',
        message: `Edge ${edge.id} starts at unknown node ${edge.from}`,
        edgeId: edge.id,
      });
    }
    if (!byId.has(edge.to)) {
      errors.push({
        code: 'DANGLING_EDGE',
        message: `Edge ${edge.id} points to unknown node ${edge.to}`,
        edgeId: edge.id,
      });
    }
  }
  const entry = byId.get(def.entryNodeId);
  if (!entry) {
    errors.push({
      code: 'ENTRY_NOT_FOUND',
      message: `entryNodeId ${def.entryNodeId} does not match any node`,
    });
  } else if (entry.type !== 'trigger') {
    errors.push({
      code: 'ENTRY_NOT_TRIGGER',
      message: 'The entry node must be a trigger',
      nodeId: entry.id,
    });
  }
  for (const node of def.nodes) {
    if (node.type === 'trigger' && node.id !== def.entryNodeId) {
      errors.push({
        code: 'EXTRA_TRIGGER',
        message: `Node ${node.id} is a trigger but not the entry node`,
        nodeId: node.id,
      });
    }
    if (def.edges.some((edge) => edge.to === node.id && node.type === 'trigger')) {
      errors.push({
        code: 'TRIGGER_HAS_INCOMING',
        message: `Trigger ${node.id} may not have incoming edges`,
        nodeId: node.id,
      });
    }
    const edges = outgoing(def, node.id);
    if (node.type === 'end') {
      if (edges.length > 0) {
        warnings.push({
          code: 'END_HAS_OUTGOING',
          message: `End node ${node.id} has outgoing edges that are ignored`,
          nodeId: node.id,
        });
      }
      continue;
    }
    const regular = edges.filter((edge) => edge.when !== 'error');
    if (regular.length === 0) {
      errors.push({
        code: 'NO_OUTGOING_EDGE',
        message: `Node ${node.id} has no outgoing path`,
        nodeId: node.id,
      });
    }
    if (node.type === 'condition') {
      for (const label of ['true', 'false']) {
        if (!edges.some((edge) => edge.when === label)) {
          errors.push({
            code: 'MISSING_BRANCH',
            message: `Condition ${node.id} needs an edge with when "${label}"`,
            nodeId: node.id,
          });
        }
      }
    }
    if (node.type === 'branch') {
      const cases = Array.isArray(node.config.cases) ? (node.config.cases as string[]) : [];
      for (const value of cases) {
        if (!edges.some((edge) => edge.when === value)) {
          errors.push({
            code: 'MISSING_BRANCH',
            message: `Branch ${node.id} needs an edge for case "${value}"`,
            nodeId: node.id,
          });
        }
      }
      if (!edges.some((edge) => edge.when === 'default')) {
        errors.push({
          code: 'MISSING_BRANCH',
          message: `Branch ${node.id} needs a default edge`,
          nodeId: node.id,
        });
      }
    }
    if (node.config.onError === 'continue' && !edges.some((edge) => edge.when === 'error')) {
      warnings.push({
        code: 'NO_ERROR_EDGE',
        message: `Node ${node.id} continues on error but has no edge with when "error"`,
        nodeId: node.id,
      });
    }
  }
  checkReachability(def, byId, errors, warnings);
}

function checkReachability(
  def: WorkflowDefinition,
  byId: Map<string, WorkflowNode>,
  errors: DefinitionIssue[],
  warnings: DefinitionIssue[],
): void {
  if (!byId.has(def.entryNodeId)) {
    return;
  }
  const visited = new Set<string>();
  const onStack = new Set<string>();
  let cycleFound = false;
  const visit = (nodeId: string): void => {
    visited.add(nodeId);
    onStack.add(nodeId);
    for (const edge of outgoing(def, nodeId)) {
      if (!byId.has(edge.to)) continue;
      if (onStack.has(edge.to)) {
        cycleFound = true;
      } else if (!visited.has(edge.to)) {
        visit(edge.to);
      }
    }
    onStack.delete(nodeId);
  };
  visit(def.entryNodeId);
  for (const node of def.nodes) {
    if (!visited.has(node.id)) {
      errors.push({
        code: 'UNREACHABLE_NODE',
        message: `Node ${node.id} cannot be reached from the trigger`,
        nodeId: node.id,
      });
    }
  }
  if (cycleFound) {
    warnings.push({
      code: 'CYCLE',
      message: 'The workflow contains a loop. Executions stop when the step limit is reached',
    });
  }
}

export function validateWorkflowDefinition(input: unknown): DefinitionValidationResult {
  const errors: DefinitionIssue[] = [];
  const warnings: DefinitionIssue[] = [];
  const def = validateShape(input, errors);
  if (!def) {
    return { valid: false, errors, warnings };
  }
  for (const node of def.nodes) {
    for (const message of validateNodeConfig(node)) {
      errors.push({
        code: 'INVALID_CONFIG',
        message: `Node ${node.id}: ${message}`,
        nodeId: node.id,
      });
    }
  }
  checkGraph(def, errors, warnings);
  return { valid: errors.length === 0, errors, warnings };
}
