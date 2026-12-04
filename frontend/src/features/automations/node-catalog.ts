import type { NodeConfig, NodeType, WorkflowNode } from './types';

export interface NodeMeta {
  label: string;
  group: 'Flow' | 'Messaging' | 'Contact' | 'Integrations' | 'Commerce';
  description: string;
  defaults: () => NodeConfig;
}

export const NODE_META: Record<NodeType, NodeMeta> = {
  trigger: { label: 'Trigger', group: 'Flow', description: 'Where every run starts.', defaults: () => ({}) },
  condition: {
    label: 'Condition',
    group: 'Flow',
    description: 'Goes down the true or false path.',
    defaults: () => ({ condition: { combinator: 'and', rules: [{ left: 'event.payload.text', operator: 'contains', right: '' }] } }),
  },
  branch: {
    label: 'Branch',
    group: 'Flow',
    description: 'One path per value, plus a default.',
    defaults: () => ({ expression: 'reply.id', cases: ['yes', 'no'] }),
  },
  wait: { label: 'Wait', group: 'Flow', description: 'Pauses for a time or an event.', defaults: () => ({ durationSeconds: 3600 }) },
  wait_for_reply: {
    label: 'Wait for reply',
    group: 'Flow',
    description: 'Waits for a button tap, with a timeout path.',
    defaults: () => ({ replyIds: ['confirm'], timeoutSeconds: 86400 }),
  },
  end: { label: 'End', group: 'Flow', description: 'Stops the run.', defaults: () => ({}) },
  send_message: {
    label: 'Send message',
    group: 'Messaging',
    description: 'Text or approved template.',
    defaults: () => ({ channelId: '', type: 'TEXT', text: '' }),
  },
  notify: { label: 'Notify team', group: 'Messaging', description: 'In app notification.', defaults: () => ({ title: '' }) },
  add_tag: { label: 'Add tag', group: 'Contact', description: 'Tags the contact.', defaults: () => ({ tag: '' }) },
  remove_tag: { label: 'Remove tag', group: 'Contact', description: 'Removes a contact tag.', defaults: () => ({ tag: '' }) },
  update_contact: {
    label: 'Update contact',
    group: 'Contact',
    description: 'Sets attributes or opt in.',
    defaults: () => ({ attributes: { key: 'value' } }),
  },
  assign_conversation: {
    label: 'Assign conversation',
    group: 'Contact',
    description: 'Hands over to a team or agent.',
    defaults: () => ({ teamId: '' }),
  },
  http_request: {
    label: 'HTTP request',
    group: 'Integrations',
    description: 'Calls an external API.',
    defaults: () => ({ method: 'POST', url: 'https://', timeoutMs: 10000 }),
  },
  invoke_ai_agent: { label: 'AI agent', group: 'Integrations', description: 'Lets an agent reply.', defaults: () => ({ agentId: '' }) },
  google_sheets_append: {
    label: 'Google Sheets row',
    group: 'Integrations',
    description: 'Appends one row.',
    defaults: () => ({ integrationId: '', spreadsheetId: '', sheetName: 'Sheet1', columns: ['{{contact.phoneE164}}'] }),
  },
  shopify_tag_order: { label: 'Tag order', group: 'Commerce', description: 'Adds Shopify order tags.', defaults: () => ({ tags: ['whatsapp'] }) },
  shopify_cancel_order: {
    label: 'Cancel order',
    group: 'Commerce',
    description: 'Cancels the Shopify order.',
    defaults: () => ({ reason: 'customer' }),
  },
  shopify_add_note: { label: 'Order note', group: 'Commerce', description: 'Adds a note to the order.', defaults: () => ({ note: '' }) },
  shopify_create_discount: {
    label: 'Discount code',
    group: 'Commerce',
    description: 'Creates a single use code.',
    defaults: () => ({ title: 'WhatsApp offer', percentage: 10, expiresInHours: 48, saveAs: 'discount' }),
  },
  razorpay_payment_link: {
    label: 'Payment link',
    group: 'Commerce',
    description: 'Razorpay link for COD to prepaid.',
    defaults: () => ({ saveAs: 'paymentLink', expiresInHours: 24 }),
  },
};

export const PALETTE_GROUPS: NodeMeta['group'][] = ['Flow', 'Messaging', 'Contact', 'Integrations', 'Commerce'];

export interface NodeOutput {
  // Handle id: "next" for the unlabeled path, otherwise the edge's `when` value.
  handle: string;
  label: string;
  tone: 'normal' | 'error' | 'muted';
}

export const NEXT = 'next';

// Every outcome a node can produce, in the order the backend checks them (edge-rules.ts).
export function nodeOutputs(node: Pick<WorkflowNode, 'type' | 'config'>): NodeOutput[] {
  const error: NodeOutput = { handle: 'error', label: 'error', tone: 'error' };
  switch (node.type) {
    case 'end':
      return [];
    case 'trigger':
      return [{ handle: NEXT, label: '', tone: 'normal' }];
    case 'condition':
      return [
        { handle: 'true', label: 'true', tone: 'normal' },
        { handle: 'false', label: 'false', tone: 'normal' },
        error,
      ];
    case 'branch': {
      const cases = Array.isArray(node.config.cases) ? (node.config.cases as unknown[]).map(String).filter(Boolean) : [];
      return [
        ...[...new Set(cases)].map((c) => ({ handle: c, label: c, tone: 'normal' as const })),
        { handle: 'default', label: 'default', tone: 'muted' },
        error,
      ];
    }
    case 'wait_for_reply':
      return [
        { handle: NEXT, label: 'reply', tone: 'normal' },
        { handle: 'timeout', label: 'timeout', tone: 'muted' },
        error,
      ];
    default:
      return [{ handle: NEXT, label: '', tone: 'normal' }, error];
  }
}

export function whenForHandle(handle: string | null | undefined): string | undefined {
  return !handle || handle === NEXT ? undefined : handle;
}

export function handleForWhen(when: string | undefined): string {
  return when ?? NEXT;
}

// One line under the node title so the canvas reads without opening every panel.
export function nodeSummary(node: WorkflowNode): string {
  const c = node.config;
  const s = (v: unknown) => (typeof v === 'string' ? v : '');
  switch (node.type) {
    case 'trigger':
      return s(c.type);
    case 'send_message':
      return c.type === 'TEMPLATE' ? `Template ${s((c.template as { name?: string } | undefined)?.name)}` : s(c.text).slice(0, 48);
    case 'wait':
      if (typeof c.durationSeconds === 'number') return formatDuration(c.durationSeconds);
      if (c.untilTime) return `Until ${s(c.untilTime)}`;
      return c.untilEvent ? `Until ${s((c.untilEvent as { event?: string }).event)}` : '';
    case 'wait_for_reply':
      return `Up to ${formatDuration(Number(c.timeoutSeconds) || 0)}`;
    case 'add_tag':
    case 'remove_tag':
      return s(c.tag);
    case 'branch':
      return s(c.expression);
    case 'http_request':
      return `${s(c.method)} ${s(c.url)}`.slice(0, 48);
    case 'notify':
      return s(c.title);
    case 'shopify_add_note':
      return s(c.note).slice(0, 48);
    case 'shopify_tag_order':
      return Array.isArray(c.tags) ? c.tags.join(', ') : '';
    case 'condition': {
      const rules = (c.condition as { rules?: unknown[] } | undefined)?.rules ?? [];
      return `${rules.length} ${rules.length === 1 ? 'rule' : 'rules'}`;
    }
    default:
      return '';
  }
}

export function formatDuration(seconds: number): string {
  if (!seconds) return '0 minutes';
  if (seconds % 86400 === 0) return `${seconds / 86400} ${seconds === 86400 ? 'day' : 'days'}`;
  if (seconds % 3600 === 0) return `${seconds / 3600} ${seconds === 3600 ? 'hour' : 'hours'}`;
  if (seconds % 60 === 0) return `${seconds / 60} min`;
  return `${seconds} s`;
}
