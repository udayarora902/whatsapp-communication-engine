import { ConditionGroup } from '../expressions/condition.types';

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

// Events an execution may pause on with a wait node of kind untilEvent. Order events resume only
// executions of the same contact, and for order scoped executions only the same order.
export const WAITABLE_EVENTS = [
  'message.received',
  'order.created',
  'order.prepaid_converted',
] as const;
export type WaitableEvent = (typeof WAITABLE_EVENTS)[number];

export const MAX_NODES = 200;
export const DEFAULT_MAX_STEPS = 500;
export const MAX_WAIT_SECONDS = 90 * 24 * 3600;
export const HTTP_BODY_CAP_BYTES = 64 * 1024;

export interface RetryConfig {
  maxAttempts?: number;
}

// Fields every node config may carry regardless of type.
export interface CommonNodeConfig {
  retry?: RetryConfig;
  onError?: 'fail' | 'continue';
}

export interface TriggerConfig extends CommonNodeConfig {
  type: TriggerType;
  cron?: string;
  segmentId?: string;
  filters?: ConditionGroup;
}

export interface ConditionConfig extends CommonNodeConfig {
  condition: ConditionGroup;
}

export interface BranchConfig extends CommonNodeConfig {
  expression: string;
  cases: string[];
}

export interface WaitConfig extends CommonNodeConfig {
  durationSeconds?: number;
  untilTime?: string;
  timezone?: string;
  untilEvent?: { event: WaitableEvent; timeoutSeconds: number };
}

export interface SendMessageConfig extends CommonNodeConfig {
  channelId: string;
  type: 'TEXT' | 'TEMPLATE';
  text?: string;
  // quickReplyPayloads fill the template's quick reply buttons in order, so replies come back
  // with a known id that wait_for_reply and branch nodes can match.
  template?: {
    name: string;
    language: string;
    variables?: string[];
    quickReplyPayloads?: string[];
  };
  // Rewrites URLs (text body, template variables) into tracked short links.
  trackLinks?: boolean;
}

export interface TagConfig extends CommonNodeConfig {
  tag: string;
}

export interface UpdateContactConfig extends CommonNodeConfig {
  attributes?: Record<string, unknown>;
  optInStatus?: 'UNKNOWN' | 'OPTED_IN' | 'OPTED_OUT';
}

export interface AssignConversationConfig extends CommonNodeConfig {
  teamId?: string;
  assigneeId?: string;
}

export interface HttpRequestConfig extends CommonNodeConfig {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  url: string;
  headers?: Record<string, string>;
  body?: string | Record<string, unknown>;
  timeoutMs?: number;
  saveAs?: string;
  allowPrivateTargets?: boolean;
}

export interface InvokeAiAgentConfig extends CommonNodeConfig {
  agentId: string;
}

export interface NotifyConfig extends CommonNodeConfig {
  title: string;
  body?: string;
  userId?: string;
}

// Appends one row to a Google Sheet. Each column is a Handlebars template rendered against the
// execution context, in sheet column order.
export interface GoogleSheetsAppendConfig extends CommonNodeConfig {
  integrationId: string;
  spreadsheetId: string;
  sheetName: string;
  columns: string[];
}

export type NodeConfig =
  | TriggerConfig
  | ConditionConfig
  | BranchConfig
  | WaitConfig
  | SendMessageConfig
  | TagConfig
  | UpdateContactConfig
  | AssignConversationConfig
  | HttpRequestConfig
  | InvokeAiAgentConfig
  | NotifyConfig
  | GoogleSheetsAppendConfig
  | CommonNodeConfig;

export interface WorkflowNode {
  id: string;
  type: NodeType;
  name?: string;
  config: Record<string, unknown>;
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

export interface WorkflowSettings {
  maxSteps?: number;
  dedupeWindowMinutes?: number;
}

export interface DefinitionIssue {
  code: string;
  message: string;
  nodeId?: string;
  edgeId?: string;
}

export interface DefinitionValidationResult {
  valid: boolean;
  errors: DefinitionIssue[];
  warnings: DefinitionIssue[];
}

export function isNodeType(value: unknown): value is NodeType {
  return typeof value === 'string' && (NODE_TYPES as readonly string[]).includes(value);
}

export function isTriggerType(value: unknown): value is TriggerType {
  return typeof value === 'string' && (TRIGGER_TYPES as readonly string[]).includes(value);
}
