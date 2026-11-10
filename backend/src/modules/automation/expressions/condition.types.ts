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

// Operators that need a lookup outside the evaluation context and therefore run through async hooks.
export const ASYNC_OPERATORS: readonly Operator[] = ['in_segment'];

// Operators that do not read a right hand side value.
export const UNARY_OPERATORS: readonly Operator[] = ['is_set', 'is_not_set'];

export interface PathReference {
  path: string;
}

export interface ConditionRule {
  left: string;
  operator: Operator;
  right?: unknown | PathReference;
}

export interface ConditionGroup {
  combinator: 'and' | 'or';
  rules: ConditionRule[];
  groups?: ConditionGroup[];
}

export interface EvaluationContact {
  id?: string;
  tags?: string[];
  [key: string]: unknown;
}

// The root object every path in a rule or a template resolves against.
export interface EvaluationContext {
  contact?: EvaluationContact | null;
  event?: { name?: string; occurredAt?: string; payload?: Record<string, unknown> } | null;
  context?: Record<string, unknown>;
  execution?: { id: string; startedAt: string };
  now: string;
  [key: string]: unknown;
}

export interface EvaluationHooks {
  isSegmentMember(segmentId: string, contactId: string): Promise<boolean>;
}

export const MAX_REGEX_PATTERN_LENGTH = 200;
export const MAX_REGEX_INPUT_LENGTH = 10000;

export function isOperator(value: unknown): value is Operator {
  return typeof value === 'string' && (OPERATORS as readonly string[]).includes(value);
}

export function isPathReference(value: unknown): value is PathReference {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    typeof (value as PathReference).path === 'string' &&
    Object.keys(value as object).length === 1
  );
}
