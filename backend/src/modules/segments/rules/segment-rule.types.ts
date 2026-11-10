export const RULE_COMBINATORS = ['and', 'or'] as const;
export type RuleCombinator = (typeof RULE_COMBINATORS)[number];

export const RULE_FIELDS = [
  'fullName',
  'phoneE164',
  'email',
  'city',
  'country',
  'optInStatus',
  'source',
  'createdAt',
  'lastMessageAt',
  'lastOrderAt',
  'orderCount',
  'lifetimeValue',
  'tag',
  'attribute',
] as const;
export type RuleField = (typeof RULE_FIELDS)[number];

export const RULE_OPERATORS = [
  'eq',
  'neq',
  'contains',
  'starts_with',
  'in',
  'not_in',
  'gt',
  'gte',
  'lt',
  'lte',
  'between',
  'is_set',
  'is_not_set',
  'has_tag',
  'not_has_tag',
  'within_days',
  'older_than_days',
] as const;
export type RuleOperator = (typeof RULE_OPERATORS)[number];

export type RuleValue = string | number | boolean | null | Array<string | number>;

export interface RuleCondition {
  field: RuleField;
  attributeKey?: string;
  operator: RuleOperator;
  value?: RuleValue;
}

export interface RuleGroup {
  combinator: RuleCombinator;
  conditions: RuleCondition[];
  groups?: RuleGroup[];
}

export type SegmentRules = RuleGroup;

export const MAX_RULE_DEPTH = 3;
export const MAX_RULE_CONDITIONS = 50;

export type FieldKind = 'string' | 'enum' | 'date' | 'number' | 'tag' | 'attribute';

export const FIELD_KINDS: Record<RuleField, FieldKind> = {
  fullName: 'string',
  phoneE164: 'string',
  email: 'string',
  city: 'string',
  country: 'string',
  source: 'string',
  optInStatus: 'enum',
  createdAt: 'date',
  lastMessageAt: 'date',
  lastOrderAt: 'date',
  orderCount: 'number',
  lifetimeValue: 'number',
  tag: 'tag',
  attribute: 'attribute',
};

export const OPERATORS_BY_KIND: Record<FieldKind, readonly RuleOperator[]> = {
  string: ['eq', 'neq', 'contains', 'starts_with', 'in', 'not_in', 'is_set', 'is_not_set'],
  enum: ['eq', 'neq', 'in', 'not_in'],
  date: [
    'gt',
    'gte',
    'lt',
    'lte',
    'between',
    'is_set',
    'is_not_set',
    'within_days',
    'older_than_days',
  ],
  number: ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'between', 'in', 'not_in'],
  tag: ['has_tag', 'not_has_tag'],
  attribute: [
    'eq',
    'neq',
    'contains',
    'starts_with',
    'in',
    'not_in',
    'gt',
    'gte',
    'lt',
    'lte',
    'between',
    'is_set',
    'is_not_set',
  ],
};

export const OPT_IN_STATUSES = ['UNKNOWN', 'OPTED_IN', 'OPTED_OUT'] as const;

export const EMPTY_RULES: SegmentRules = { combinator: 'and', conditions: [] };
