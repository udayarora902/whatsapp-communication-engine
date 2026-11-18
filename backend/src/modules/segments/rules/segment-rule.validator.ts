import {
  FIELD_KINDS,
  MAX_RULE_CONDITIONS,
  MAX_RULE_DEPTH,
  OPERATORS_BY_KIND,
  OPT_IN_STATUSES,
  RULE_COMBINATORS,
  RULE_FIELDS,
  RULE_OPERATORS,
  RuleCondition,
  RuleGroup,
  RuleOperator,
  SegmentRules,
} from './segment-rule.types';
import { validateEngagementValue } from './segment-engagement';

export type RuleValidation = { ok: true; rules: SegmentRules } | { ok: false; errors: string[] };

const UNARY_OPERATORS: readonly RuleOperator[] = ['is_set', 'is_not_set'];
const LIST_OPERATORS: readonly RuleOperator[] = ['in', 'not_in'];
const SCALAR_NUMBER_OPERATORS: readonly RuleOperator[] = ['gt', 'gte', 'lt', 'lte'];
const DAY_OPERATORS: readonly RuleOperator[] = ['within_days', 'older_than_days'];

// Validates untyped JSON rules into a typed tree. Messages name the path of the offending node so
// a UI can highlight it, and the depth and size limits keep compiled queries bounded.
export function validateSegmentRules(input: unknown): RuleValidation {
  const errors: string[] = [];
  const counter = { conditions: 0 };
  if (!isRecord(input)) {
    return { ok: false, errors: ['rules must be an object with combinator and conditions'] };
  }
  validateGroup(input, 'rules', 1, errors, counter);
  if (counter.conditions > MAX_RULE_CONDITIONS) {
    errors.push(
      `rules contain ${counter.conditions} conditions; the maximum is ${MAX_RULE_CONDITIONS}`,
    );
  }
  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, rules: input as unknown as SegmentRules };
}

function validateGroup(
  group: Record<string, unknown>,
  path: string,
  depth: number,
  errors: string[],
  counter: { conditions: number },
): void {
  if (depth > MAX_RULE_DEPTH) {
    errors.push(`${path}: groups are nested deeper than ${MAX_RULE_DEPTH} levels`);
    return;
  }
  if (!RULE_COMBINATORS.includes(group.combinator as never)) {
    errors.push(`${path}.combinator must be one of ${RULE_COMBINATORS.join(', ')}`);
  }
  if (!Array.isArray(group.conditions)) {
    errors.push(`${path}.conditions must be an array`);
  } else {
    group.conditions.forEach((condition, index) => {
      counter.conditions += 1;
      if (!isRecord(condition)) {
        errors.push(`${path}.conditions[${index}] must be an object`);
        return;
      }
      validateCondition(condition, `${path}.conditions[${index}]`, errors);
    });
  }
  if (group.groups !== undefined) {
    if (!Array.isArray(group.groups)) {
      errors.push(`${path}.groups must be an array when present`);
    } else {
      group.groups.forEach((child, index) => {
        if (!isRecord(child)) {
          errors.push(`${path}.groups[${index}] must be an object`);
          return;
        }
        validateGroup(child, `${path}.groups[${index}]`, depth + 1, errors, counter);
      });
    }
  }
  const unknown = Object.keys(group).filter(
    (k) => !['combinator', 'conditions', 'groups'].includes(k),
  );
  if (unknown.length > 0) {
    errors.push(`${path} has unknown keys: ${unknown.join(', ')}`);
  }
}

function validateCondition(
  condition: Record<string, unknown>,
  path: string,
  errors: string[],
): void {
  const field = condition.field;
  const operator = condition.operator;
  if (!RULE_FIELDS.includes(field as never)) {
    errors.push(`${path}.field must be one of ${RULE_FIELDS.join(', ')}`);
    return;
  }
  if (!RULE_OPERATORS.includes(operator as never)) {
    errors.push(`${path}.operator must be one of ${RULE_OPERATORS.join(', ')}`);
    return;
  }
  const typed = condition as unknown as RuleCondition;
  const kind = FIELD_KINDS[typed.field];
  const allowed = OPERATORS_BY_KIND[kind];
  if (!allowed.includes(typed.operator)) {
    errors.push(
      `${path}: operator ${typed.operator} is not allowed for field ${typed.field}; use ${allowed.join(', ')}`,
    );
    return;
  }
  if (kind === 'attribute') {
    if (
      typeof typed.attributeKey !== 'string' ||
      !/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(typed.attributeKey)
    ) {
      errors.push(
        `${path}.attributeKey is required for attribute conditions and must be a simple key`,
      );
    }
  } else if (typed.attributeKey !== undefined) {
    errors.push(`${path}.attributeKey is only valid when field is attribute`);
  }
  validateValue(typed, kind, path, errors);
}

function validateValue(
  condition: RuleCondition,
  kind: string,
  path: string,
  errors: string[],
): void {
  const { operator, value } = condition;
  if (kind === 'engagement') {
    validateEngagementValue(value, path, errors);
    return;
  }
  if (UNARY_OPERATORS.includes(operator)) {
    if (value !== undefined && value !== null) {
      errors.push(`${path}.value must be omitted for ${operator}`);
    }
    return;
  }
  if (value === undefined || value === null) {
    errors.push(`${path}.value is required for ${operator}`);
    return;
  }
  if (LIST_OPERATORS.includes(operator)) {
    if (!Array.isArray(value) || value.length === 0 || value.length > 200) {
      errors.push(`${path}.value must be a non-empty array of at most 200 items for ${operator}`);
    } else if (kind === 'enum' && value.some((v) => !OPT_IN_STATUSES.includes(v as never))) {
      errors.push(`${path}.value entries must be one of ${OPT_IN_STATUSES.join(', ')}`);
    }
    return;
  }
  if (operator === 'between') {
    if (!Array.isArray(value) || value.length !== 2) {
      errors.push(`${path}.value must be a two element array [from, to] for between`);
    } else if (
      kind === 'date' &&
      value.some((v) => typeof v !== 'string' || Number.isNaN(Date.parse(v)))
    ) {
      errors.push(`${path}.value must hold two ISO 8601 dates for between`);
    } else if (kind === 'number' && value.some((v) => typeof v !== 'number')) {
      errors.push(`${path}.value must hold two numbers for between`);
    }
    return;
  }
  if (Array.isArray(value)) {
    errors.push(`${path}.value must be a single value for ${operator}`);
    return;
  }
  if (DAY_OPERATORS.includes(operator)) {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 36500) {
      errors.push(`${path}.value must be a whole number of days for ${operator}`);
    }
    return;
  }
  if (operator === 'has_tag' || operator === 'not_has_tag') {
    if (typeof value !== 'string' || value.length === 0) {
      errors.push(`${path}.value must be a tag id or tag name for ${operator}`);
    }
    return;
  }
  if (kind === 'enum' && !OPT_IN_STATUSES.includes(value as never)) {
    errors.push(`${path}.value must be one of ${OPT_IN_STATUSES.join(', ')}`);
    return;
  }
  if (kind === 'number' && typeof value !== 'number') {
    errors.push(`${path}.value must be a number for field ${condition.field}`);
    return;
  }
  if (kind === 'date' && SCALAR_NUMBER_OPERATORS.includes(operator)) {
    if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
      errors.push(`${path}.value must be an ISO 8601 date for ${operator} on ${condition.field}`);
    }
    return;
  }
  if (kind === 'string' && typeof value !== 'string') {
    errors.push(`${path}.value must be a string for field ${condition.field}`);
  }
  if (kind === 'attribute' && typeof value === 'object') {
    errors.push(`${path}.value must be a primitive for attribute conditions`);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function countConditions(group: RuleGroup): number {
  return (
    group.conditions.length + (group.groups ?? []).reduce((sum, g) => sum + countConditions(g), 0)
  );
}
