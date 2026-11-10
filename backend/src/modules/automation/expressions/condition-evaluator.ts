import {
  ASYNC_OPERATORS,
  ConditionGroup,
  ConditionRule,
  EvaluationContext,
  EvaluationHooks,
  Operator,
  UNARY_OPERATORS,
  isOperator,
  isPathReference,
} from './condition.types';
import {
  compareOrdered,
  contains,
  hasTag,
  inList,
  isSafeRegexPattern,
  isUnset,
  looseEquals,
  matchesRegex,
  startsWith,
  toText,
} from './operators';
import { isValidPath, resolvePath } from './path-resolver';

export class AsyncOperatorError extends Error {
  constructor(operator: Operator) {
    super(`Operator ${operator} requires asynchronous evaluation`);
    this.name = 'AsyncOperatorError';
  }
}

export function resolveRight(rule: ConditionRule, ctx: EvaluationContext): unknown {
  return isPathReference(rule.right) ? resolvePath(ctx, rule.right.path) : rule.right;
}

// Evaluates a single rule that does not need external lookups. Unknown operators evaluate to false.
export function evaluateRuleSync(rule: ConditionRule, ctx: EvaluationContext): boolean {
  if (ASYNC_OPERATORS.includes(rule.operator)) {
    throw new AsyncOperatorError(rule.operator);
  }
  const left = resolvePath(ctx, rule.left);
  const right = resolveRight(rule, ctx);
  switch (rule.operator) {
    case 'eq':
      return looseEquals(left, right);
    case 'neq':
      return !looseEquals(left, right);
    case 'gt':
      return compareOrdered(left, right) === 1;
    case 'gte': {
      const result = compareOrdered(left, right);
      return result === 1 || result === 0;
    }
    case 'lt':
      return compareOrdered(left, right) === -1;
    case 'lte': {
      const result = compareOrdered(left, right);
      return result === -1 || result === 0;
    }
    case 'contains':
      return contains(left, right);
    case 'not_contains':
      return !contains(left, right);
    case 'starts_with':
      return startsWith(left, right);
    case 'in':
      return inList(left, right);
    case 'not_in':
      return !inList(left, right);
    case 'is_set':
      return !isUnset(left);
    case 'is_not_set':
      return isUnset(left);
    case 'matches_regex':
      return matchesRegex(left, right);
    case 'has_tag':
      return hasTag(ctx.contact?.tags, right);
    case 'not_has_tag':
      return !hasTag(ctx.contact?.tags, right);
    default:
      return false;
  }
}

export async function evaluateRule(
  rule: ConditionRule,
  ctx: EvaluationContext,
  hooks?: EvaluationHooks,
): Promise<boolean> {
  if (rule.operator === 'in_segment') {
    const segmentId = toText(resolveRight(rule, ctx));
    const contactId = toText(resolvePath(ctx, rule.left) ?? ctx.contact?.id);
    if (!hooks || segmentId.length === 0 || contactId.length === 0) {
      return false;
    }
    return hooks.isSegmentMember(segmentId, contactId);
  }
  return evaluateRuleSync(rule, ctx);
}

function combine(results: boolean[], combinator: 'and' | 'or'): boolean {
  if (results.length === 0) {
    return true;
  }
  return combinator === 'or' ? results.some(Boolean) : results.every(Boolean);
}

// Synchronous evaluation for groups made only of sync rules, used by trigger filters on hot paths.
export function evaluateConditionSync(group: ConditionGroup, ctx: EvaluationContext): boolean {
  const results = group.rules.map((rule) => evaluateRuleSync(rule, ctx));
  for (const nested of group.groups ?? []) {
    results.push(evaluateConditionSync(nested, ctx));
  }
  return combine(results, group.combinator);
}

export async function evaluateCondition(
  group: ConditionGroup,
  ctx: EvaluationContext,
  hooks?: EvaluationHooks,
): Promise<boolean> {
  const results: boolean[] = [];
  for (const rule of group.rules) {
    results.push(await evaluateRule(rule, ctx, hooks));
  }
  for (const nested of group.groups ?? []) {
    results.push(await evaluateCondition(nested, ctx, hooks));
  }
  return combine(results, group.combinator);
}

export function conditionUsesAsyncOperators(group: ConditionGroup): boolean {
  if (group.rules.some((rule) => ASYNC_OPERATORS.includes(rule.operator))) {
    return true;
  }
  return (group.groups ?? []).some((nested) => conditionUsesAsyncOperators(nested));
}

// Structural validation producing human readable messages. Used by the definition validator.
export function validateConditionGroup(value: unknown, path = 'condition', depth = 0): string[] {
  const errors: string[] = [];
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return [`${path} must be an object with combinator and rules`];
  }
  if (depth > 5) {
    return [`${path} nests groups deeper than 5 levels`];
  }
  const group = value as Partial<ConditionGroup>;
  if (group.combinator !== 'and' && group.combinator !== 'or') {
    errors.push(`${path}.combinator must be "and" or "or"`);
  }
  if (!Array.isArray(group.rules)) {
    errors.push(`${path}.rules must be an array`);
  } else {
    group.rules.forEach((rule, index) => {
      errors.push(...validateRule(rule, `${path}.rules[${index}]`));
    });
  }
  if (group.groups !== undefined) {
    if (!Array.isArray(group.groups)) {
      errors.push(`${path}.groups must be an array when present`);
    } else {
      group.groups.forEach((nested, index) => {
        errors.push(...validateConditionGroup(nested, `${path}.groups[${index}]`, depth + 1));
      });
    }
  }
  return errors;
}

function validateRule(value: unknown, path: string): string[] {
  const errors: string[] = [];
  if (typeof value !== 'object' || value === null) {
    return [`${path} must be an object`];
  }
  const rule = value as Partial<ConditionRule>;
  if (!isValidPath(rule.left)) {
    errors.push(`${path}.left must be a dotted path such as contact.attributes.city`);
  }
  if (!isOperator(rule.operator)) {
    errors.push(`${path}.operator is not a supported operator`);
    return errors;
  }
  if (UNARY_OPERATORS.includes(rule.operator)) {
    return errors;
  }
  if (rule.right === undefined) {
    errors.push(`${path}.right is required for operator ${rule.operator}`);
  } else if (isPathReference(rule.right) && !isValidPath(rule.right.path)) {
    errors.push(`${path}.right.path must be a valid dotted path`);
  }
  if (rule.operator === 'matches_regex' && typeof rule.right === 'string') {
    if (!matchesRegexPatternIsSafe(rule.right)) {
      errors.push(
        `${path}.right is not a safe regular expression (max 200 chars, no nested quantifiers)`,
      );
    }
  }
  return errors;
}

function matchesRegexPatternIsSafe(pattern: string): boolean {
  if (!isSafeRegexPattern(pattern)) {
    return false;
  }
  try {
    new RegExp(pattern);
    return true;
  } catch {
    return false;
  }
}
