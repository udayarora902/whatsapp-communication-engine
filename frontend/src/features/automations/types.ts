// Narrow views of the automation API (backend/src/modules/automation). The OpenAPI schema leaves
// these responses untyped, so only the fields this area reads are declared.

export const NODE_TYPES = [
  'trigger',
  'condition',
  'branch',
  'wait',
  'send_message',
  'add_tag',
  'remove_tag',
  'update_contact',
  'assign_conversation',
  'http_request',
  'invoke_ai_agent',
  'notify',
  'google_sheets_append',
  'wait_for_reply',
  'shopify_tag_order',
  'shopify_cancel_order',
  'shopify_add_note',
  'shopify_create_discount',
  'razorpay_payment_link',
  'end',
] as const;
export type NodeType = (typeof NODE_TYPES)[number];

export const TRIGGER_TYPES = [
  'contact.created',
  'contact.updated',
  'contact.tag_added',
  'message.received',
  'order.created',
  'order.cancelled',
  'order.shipped',
  'order.out_for_delivery',
  'order.delivered',
  'order.prepaid_converted',
  'refund.created',
  'payment.failed',
  'cart.abandoned',
  'scheduled',
  'webhook',
  'api',
] as const;
export type TriggerType = (typeof TRIGGER_TYPES)[number];

export const WAITABLE_EVENTS = ['message.received', 'order.created', 'order.prepaid_converted'] as const;
export const MAX_WAIT_SECONDS = 90 * 24 * 3600;

export const OPERATORS = [
  'eq',
  'neq',
  'gt',
  'gte',
  'lt',
  'lte',
  'contains',
  'not_contains',
  'starts_with',
  'in',
  'not_in',
  'is_set',
  'is_not_set',
  'matches_regex',
  'has_tag',
  'not_has_tag',
  'in_segment',
] as const;
export type Operator = (typeof OPERATORS)[number];
export const UNARY_OPERATORS: readonly Operator[] = ['is_set', 'is_not_set'];

export interface ConditionRule {
  left: string;
  operator: Operator;
  right?: unknown;
}

export interface ConditionGroup {
  combinator: 'and' | 'or';
  rules: ConditionRule[];
  groups?: ConditionGroup[];
}

// Positions ride along in node config under `ui`. The backend validators ignore unknown keys and
// store the definition as JSON, so layout survives saves without a separate endpoint.
export interface NodeUi {
  x: number;
  y: number;
}

export type NodeConfig = Record<string, unknown> & { ui?: NodeUi };

export interface WorkflowNode {
  id: string;
  type: NodeType;
  name?: string;
  config: NodeConfig;
}

export interface WorkflowEdge {
  id: string;
  from: string;
  to: string;
  label?: string;
  when?: string;
}

export interface WorkflowDefinition {
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  entryNodeId: string;
}

export type WorkflowStatus = 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'ARCHIVED';

export interface WorkflowVersion {
  id: string;
  version: number;
  definition: WorkflowDefinition;
  publishedAt: string | null;
  createdAt: string;
}

export interface Workflow {
  id: string;
  name: string;
  description: string | null;
  status: WorkflowStatus;
  triggerType: string;
  triggerConfig: Record<string, unknown>;
  activeVersionId: string | null;
  /** Start of the most recent run; only the list endpoint fills it in. */
  lastRunAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowDetail extends Workflow {
  activeVersion: WorkflowVersion | null;
  versions: WorkflowVersion[];
}

export interface Paginated<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  hasMore: boolean;
}

export interface DefinitionIssue {
  code: string;
  message: string;
  nodeId?: string;
  edgeId?: string;
}

export interface ValidationResult {
  valid: boolean;
  errors: DefinitionIssue[];
  warnings: DefinitionIssue[];
}

export interface TemplateInputSpec {
  key: string;
  type: 'string' | 'uuid' | 'integer' | 'number' | 'cron';
  required: boolean;
  description: string;
  default?: string | number;
  min?: number;
  max?: number;
}

export interface WorkflowTemplate {
  key: string;
  name: string;
  description: string;
  category: string;
  triggerType: string;
  messageTemplates: Array<{ input: string; variables: string[]; buttons?: string[] }>;
  inputs: TemplateInputSpec[];
}

export type ExecutionStatus = 'RUNNING' | 'WAITING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';

export interface Execution {
  id: string;
  workflowId: string;
  versionId: string;
  contactId: string | null;
  conversationId: string | null;
  status: ExecutionStatus;
  currentNodeId: string | null;
  stepCount: number;
  error: string | null;
  startedAt: string;
  resumeAt: string | null;
  finishedAt: string | null;
}

export interface ExecutionStep {
  id: string;
  nodeId: string;
  nodeType: string;
  sequence: number;
  status: 'RUNNING' | 'WAITING' | 'COMPLETED' | 'FAILED' | 'SKIPPED';
  input: unknown;
  output: unknown;
  error: string | null;
  attempt: number;
  startedAt: string;
  finishedAt: string | null;
}

export interface PendingWait {
  event: string;
  nodeId: string;
  timeoutAt: string;
  replyIds?: string[];
}

export interface ExecutionDetail extends Execution {
  context: Record<string, unknown> & { waitingFor?: PendingWait };
  triggerEvent: unknown;
  steps: ExecutionStep[];
  workflow: { id: string; name: string; triggerType: string };
  version: { id: string; version: number };
}

export interface ChannelOption {
  id: string;
  name: string;
  status: string;
}

export function humanize(value: string): string {
  const text = value.replace(/[._]/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
