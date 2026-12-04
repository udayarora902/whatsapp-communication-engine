import { z } from 'zod';
import { MAX_WAIT_SECONDS, OPERATORS, TRIGGER_TYPES, UNARY_OPERATORS, WAITABLE_EVENTS, type NodeType } from './types';

// Client side mirror of backend/src/modules/automation/definition/*validator.ts. It catches
// mistakes while typing; POST /automations/validate stays the authority before save and publish.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PATH = /^[A-Za-z_$][A-Za-z0-9_$-]*(\.[A-Za-z0-9_$-]+)*$/;
const IDENT = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const CRON = /^\s*\S+\s+\S+\s+\S+\s+\S+\s+\S+\s*$/;

const text = (max: number, message: string) => z.string({ error: message }).trim().min(1, message).max(max, message);
const uuid = (message: string) => z.string({ error: message }).regex(UUID, message);
const optionalUuid = (message: string) => uuid(message).optional();
const path = z.string({ error: 'Use a dotted path such as contact.attributes.city' }).max(200).regex(PATH, 'Use a dotted path such as contact.attributes.city');
const saveAs = z.string({ error: 'Name the result, for example paymentLink' }).regex(IDENT, 'Letters, digits and underscore only, starting with a letter');
const int = (min: number, max: number, message: string) => z.number({ error: message }).int(message).min(min, message).max(max, message);
const tags = z
  .array(z.string().trim().min(1, 'Tags cannot be empty').max(40, 'Tags are at most 40 characters').refine((t) => !t.includes(','), 'Tags cannot contain commas'))
  .min(1, 'Add at least one tag')
  .max(10, 'At most 10 tags');

const common = {
  retry: z.object({ maxAttempts: int(1, 10, 'Retries must be between 1 and 10') }).optional(),
  onError: z.enum(['fail', 'continue']).optional(),
};
const obj = <T extends z.ZodRawShape>(shape: T) => z.looseObject({ ...common, ...shape });

const rule = z
  .looseObject({ left: path, operator: z.enum(OPERATORS, { error: 'Pick an operator' }), right: z.unknown().optional() })
  .superRefine((r, ctx) => {
    if (UNARY_OPERATORS.includes(r.operator)) return;
    if (r.right === undefined || r.right === '') ctx.addIssue({ code: 'custom', path: ['right'], message: 'Enter a value to compare with' });
    const ref = r.right as { path?: unknown } | undefined;
    if (ref && typeof ref === 'object' && !Array.isArray(ref) && !PATH.test(String(ref.path ?? ''))) {
      ctx.addIssue({ code: 'custom', path: ['right'], message: 'The compared field must be a dotted path' });
    }
    if (r.operator === 'matches_regex' && typeof r.right === 'string' && r.right.length > 200) {
      ctx.addIssue({ code: 'custom', path: ['right'], message: 'Patterns are at most 200 characters' });
    }
  });
const group: z.ZodType = z.lazy(() =>
  z.looseObject({ combinator: z.enum(['and', 'or']), rules: z.array(rule).min(1, 'Add at least one rule'), groups: z.array(group).optional() }),
);

const wait = obj({
  durationSeconds: int(1, MAX_WAIT_SECONDS, 'Wait between 1 second and 90 days').optional(),
  untilTime: z.string().regex(TIME, 'Use 24 hour time such as 09:30').optional(),
  timezone: text(64, 'Use a timezone such as Asia/Kolkata').optional(),
  untilEvent: z
    .object({ event: z.enum(WAITABLE_EVENTS, { error: 'Pick an event' }), timeoutSeconds: int(1, MAX_WAIT_SECONDS, 'Timeout between 1 second and 90 days') })
    .optional(),
}).refine((c) => ['durationSeconds', 'untilTime', 'untilEvent'].filter((k) => c[k] !== undefined).length === 1, {
  message: 'Choose exactly one way to wait',
  path: ['mode'],
});

const sendMessage = obj({
  channelId: uuid('Pick the WhatsApp number to send from'),
  type: z.enum(['TEXT', 'TEMPLATE']),
  text: z.string().max(4096, 'At most 4096 characters').optional(),
  template: z
    .object({
      name: text(512, 'Enter the approved template name'),
      language: text(16, 'Enter the template language, such as en'),
      variables: z.array(z.string()).optional(),
      quickReplyPayloads: z.array(text(256, 'Payloads are 1 to 256 characters')).min(1).max(10, 'At most 10 quick replies').optional(),
    })
    .optional(),
  trackLinks: z.boolean().optional(),
}).superRefine((c, ctx) => {
  if (c.type === 'TEXT' && !(typeof c.text === 'string' && c.text.trim())) ctx.addIssue({ code: 'custom', path: ['text'], message: 'Write the message' });
  if (c.type === 'TEMPLATE' && !c.template) ctx.addIssue({ code: 'custom', path: ['template', 'name'], message: 'Enter the approved template name' });
});

const shopifyOrder = { integrationId: optionalUuid('Store id must be a UUID'), orderId: text(200, 'Order id cannot be empty').optional() };

export const NODE_SCHEMAS: Record<NodeType, z.ZodType> = {
  trigger: obj({ type: z.enum(TRIGGER_TYPES), cron: z.string().optional(), segmentId: z.string().optional() }).superRefine((c, ctx) => {
    if (c.type !== 'scheduled') return;
    if (!CRON.test(String(c.cron ?? ''))) ctx.addIssue({ code: 'custom', path: ['cron'], message: 'Use a five field cron expression' });
    if (!UUID.test(String(c.segmentId ?? ''))) ctx.addIssue({ code: 'custom', path: ['segmentId'], message: 'Scheduled flows need a segment id' });
  }),
  condition: obj({ condition: group }),
  branch: obj({
    expression: path,
    cases: z.array(text(100, 'Cases are 1 to 100 characters')).min(1, 'Add at least one case').refine((c) => new Set(c).size === c.length, 'Cases must be unique'),
  }),
  wait,
  wait_for_reply: obj({
    replyIds: z.array(text(256, 'Reply ids cannot be empty')).min(1, 'Add at least one reply id').max(10, 'At most 10 reply ids').refine((c) => new Set(c).size === c.length, 'Reply ids must be unique'),
    timeoutSeconds: int(60, MAX_WAIT_SECONDS, 'Timeout between 1 minute and 90 days'),
    matchRepliedMessage: z.boolean().optional(),
  }),
  end: z.looseObject({}),
  send_message: sendMessage,
  notify: obj({ title: text(200, 'Give the notification a title'), body: text(2000, 'At most 2000 characters').optional(), userId: optionalUuid('Member id must be a UUID') }),
  add_tag: obj({ tag: text(64, 'Enter a tag of at most 64 characters') }),
  remove_tag: obj({ tag: text(64, 'Enter a tag of at most 64 characters') }),
  update_contact: obj({
    attributes: z.record(z.string(), z.unknown()).refine((a) => Object.keys(a).length > 0, 'Add at least one attribute').optional(),
    optInStatus: z.enum(['UNKNOWN', 'OPTED_IN', 'OPTED_OUT']).optional(),
  }).refine((c) => c.attributes !== undefined || c.optInStatus !== undefined, { message: 'Set attributes or an opt in status', path: ['attributes'] }),
  assign_conversation: obj({ teamId: optionalUuid('Team id must be a UUID'), assigneeId: optionalUuid('Member id must be a UUID') }).refine(
    (c) => c.teamId !== undefined || c.assigneeId !== undefined,
    { message: 'Pick a team or a member', path: ['teamId'] },
  ),
  http_request: obj({
    method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
    url: z.string().max(2048).regex(/^https?:\/\/\S+/i, 'Use a full http or https URL'),
    headers: z.record(z.string(), z.string()).optional(),
    body: z.union([z.string(), z.record(z.string(), z.unknown())]).optional(),
    timeoutMs: int(100, 30000, 'Timeout between 100 and 30000 ms').optional(),
    saveAs: saveAs.optional(),
    allowPrivateTargets: z.boolean().optional(),
  }),
  invoke_ai_agent: obj({ agentId: uuid('Pick an AI agent') }),
  google_sheets_append: obj({
    integrationId: uuid('Pick the Google connection'),
    spreadsheetId: z.string().regex(/^[A-Za-z0-9_-]{10,200}$/, 'Paste the spreadsheet id from its URL'),
    sheetName: text(100, 'Enter the sheet tab name').refine((s) => !/[[\]*?/\\:]/.test(s), 'Sheet names cannot contain [ ] * ? / \\ :'),
    columns: z.array(z.string().max(2000)).min(1, 'Add at least one column').max(50, 'At most 50 columns'),
  }),
  shopify_tag_order: obj({ ...shopifyOrder, tags }),
  shopify_cancel_order: obj({ ...shopifyOrder, reason: z.enum(['customer', 'inventory', 'fraud', 'declined', 'other']).optional(), tags: tags.optional() }),
  shopify_add_note: obj({ ...shopifyOrder, note: text(2000, 'Write the note') }),
  shopify_create_discount: obj({
    integrationId: optionalUuid('Store id must be a UUID'),
    title: text(255, 'Give the discount a title'),
    percentage: z.number().min(1, 'Between 1 and 100').max(100, 'Between 1 and 100').optional(),
    fixedAmount: z.number().min(1, 'Must be positive').max(1_000_000).optional(),
    expiresInHours: int(1, 24 * 90, 'Between 1 hour and 90 days'),
    prefix: z.string().regex(/^[A-Za-z0-9_-]{0,20}$/, 'Letters, digits, dash and underscore, at most 20').optional(),
    saveAs,
  }).refine((c) => (c.percentage === undefined) !== (c.fixedAmount === undefined), { message: 'Use a percentage or a fixed amount, not both', path: ['percentage'] }),
  razorpay_payment_link: obj({
    ...shopifyOrder,
    amount: text(500, 'Amount cannot be empty').optional(),
    currency: text(500, 'Currency cannot be empty').optional(),
    description: text(500, 'Description cannot be empty').optional(),
    discountPercent: z.number().min(0, 'Between 0 and 90').max(90, 'Between 0 and 90').optional(),
    expiresInHours: z.number().min(1).max(24 * 90, 'At most 90 days').optional(),
    callbackUrl: z.string().regex(/^https:\/\/\S+/i, 'Use an https URL').optional(),
    saveAs,
  }),
};

// Field errors keyed by dotted path ("template.name", "condition.rules.0.right").
export function configIssues(type: NodeType, config: unknown): Record<string, string> {
  const result = NODE_SCHEMAS[type].safeParse(config);
  if (result.success) return {};
  const out: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const key = issue.path.join('.') || '_';
    out[key] ??= issue.message;
  }
  return out;
}
