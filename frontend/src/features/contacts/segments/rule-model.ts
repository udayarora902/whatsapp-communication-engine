// Mirror of backend/src/modules/segments/rules/segment-rule.types.ts. The server validates again;
// this copy drives which operators and value inputs the builder offers for each field.

export type Combinator = 'and' | 'or';
export type FieldKind = 'string' | 'enum' | 'date' | 'number' | 'tag' | 'attribute' | 'engagement' | 'click';

export interface EngagementValue {
  campaignId?: string;
  withinDays?: number;
}
export type RuleValue = string | number | boolean | null | Array<string | number> | EngagementValue;

export interface RuleCondition {
  field: string;
  attributeKey?: string;
  operator: string;
  value?: RuleValue;
}

export interface RuleGroup {
  combinator: Combinator;
  conditions: RuleCondition[];
  groups?: RuleGroup[];
}

export const MAX_DEPTH = 3;
export const EMPTY_RULES: RuleGroup = { combinator: 'and', conditions: [] };

export const FIELDS: Array<{ field: string; label: string; kind: FieldKind }> = [
  { field: 'tag', label: 'Tag', kind: 'tag' },
  { field: 'optInStatus', label: 'Consent', kind: 'enum' },
  { field: 'campaign_engagement', label: 'Campaign engagement', kind: 'engagement' },
  { field: 'lastClickedAt', label: 'Last link click', kind: 'click' },
  { field: 'lastMessageAt', label: 'Last message', kind: 'date' },
  { field: 'createdAt', label: 'Added on', kind: 'date' },
  { field: 'lastOrderAt', label: 'Last order', kind: 'date' },
  { field: 'orderCount', label: 'Order count', kind: 'number' },
  { field: 'lifetimeValue', label: 'Lifetime value', kind: 'number' },
  { field: 'fullName', label: 'Name', kind: 'string' },
  { field: 'phoneE164', label: 'Phone', kind: 'string' },
  { field: 'email', label: 'Email', kind: 'string' },
  { field: 'city', label: 'City', kind: 'string' },
  { field: 'country', label: 'Country', kind: 'string' },
  { field: 'source', label: 'Source', kind: 'string' },
  { field: 'attribute', label: 'Attribute', kind: 'attribute' },
];

export const ENGAGEMENT_OPERATORS = ['sent', 'delivered', 'read', 'not_read', 'clicked', 'not_clicked', 'replied', 'not_replied', 'converted', 'not_converted'];

export const OPERATORS_BY_KIND: Record<FieldKind, string[]> = {
  string: ['eq', 'neq', 'contains', 'starts_with', 'in', 'not_in', 'is_set', 'is_not_set'],
  enum: ['eq', 'neq', 'in', 'not_in'],
  date: ['within_days', 'older_than_days', 'gt', 'gte', 'lt', 'lte', 'between', 'is_set', 'is_not_set'],
  number: ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'between', 'in', 'not_in'],
  tag: ['has_tag', 'not_has_tag'],
  attribute: ['eq', 'neq', 'contains', 'starts_with', 'in', 'not_in', 'gt', 'gte', 'lt', 'lte', 'between', 'is_set', 'is_not_set'],
  engagement: ENGAGEMENT_OPERATORS,
  click: ['within_days', 'older_than_days', 'is_set', 'is_not_set'],
};

export const OPERATOR_LABELS: Record<string, string> = {
  eq: 'is',
  neq: 'is not',
  contains: 'contains',
  starts_with: 'starts with',
  in: 'is any of',
  not_in: 'is none of',
  gt: 'greater than',
  gte: 'at least',
  lt: 'less than',
  lte: 'at most',
  between: 'between',
  is_set: 'has a value',
  is_not_set: 'is empty',
  has_tag: 'has',
  not_has_tag: 'does not have',
  within_days: 'in the last (days)',
  older_than_days: 'more than (days) ago',
  sent: 'was sent',
  delivered: 'was delivered',
  read: 'read',
  not_read: 'did not read',
  clicked: 'clicked',
  not_clicked: 'did not click',
  replied: 'replied',
  not_replied: 'did not reply',
  converted: 'converted',
  not_converted: 'did not convert',
};

// Numeric comparison labels read better without the date wording.
export function operatorLabel(op: string, kind: FieldKind): string {
  if (kind === 'number') return ({ gt: 'more than', gte: 'at least', lt: 'less than', lte: 'at most' } as Record<string, string>)[op] ?? OPERATOR_LABELS[op] ?? op;
  if (kind === 'date') return ({ gt: 'after', gte: 'on or after', lt: 'before', lte: 'on or before' } as Record<string, string>)[op] ?? OPERATOR_LABELS[op] ?? op;
  return OPERATOR_LABELS[op] ?? op;
}

export function kindOf(field: string): FieldKind {
  return FIELDS.find((f) => f.field === field)?.kind ?? 'string';
}

export const UNARY = ['is_set', 'is_not_set'];
export const LIST = ['in', 'not_in'];
export const DAYS = ['within_days', 'older_than_days'];

export function defaultValue(kind: FieldKind, operator: string): RuleValue | undefined {
  if (kind === 'engagement') return { withinDays: 30 };
  if (UNARY.includes(operator)) return undefined;
  if (DAYS.includes(operator)) return 30;
  if (operator === 'between') return kind === 'date' ? ['', ''] : [0, 0];
  if (LIST.includes(operator)) return [];
  if (kind === 'enum') return 'OPTED_IN';
  if (kind === 'number') return 0;
  return '';
}

export function newCondition(field = 'tag'): RuleCondition {
  const kind = kindOf(field);
  const operator = OPERATORS_BY_KIND[kind][0] ?? 'eq';
  return { field, operator, value: defaultValue(kind, operator) };
}

// True when every condition has the value its operator needs. Incomplete trees are not sent for a
// preview count, so typing does not produce a stream of validation errors from the server.
export function isComplete(group: RuleGroup): boolean {
  const okCondition = (c: RuleCondition): boolean => {
    const kind = kindOf(c.field);
    if (kind === 'attribute' && !c.attributeKey) return false;
    if (kind === 'engagement') {
      const v = (c.value ?? {}) as EngagementValue;
      return !!v.campaignId || (typeof v.withinDays === 'number' && v.withinDays >= 1);
    }
    if (UNARY.includes(c.operator)) return true;
    if (Array.isArray(c.value)) return c.value.length > 0 && c.value.every((v) => v !== '' && v !== null);
    if (typeof c.value === 'number') return Number.isFinite(c.value);
    return typeof c.value === 'string' && c.value.trim() !== '';
  };
  return group.conditions.every(okCondition) && (group.groups ?? []).every(isComplete);
}

export function countConditions(group: RuleGroup): number {
  return group.conditions.length + (group.groups ?? []).reduce((n, g) => n + countConditions(g), 0);
}
