import { MAX_REGEX_INPUT_LENGTH, MAX_REGEX_PATTERN_LENGTH } from './condition.types';

// Coercion rules shared by the comparison operators:
// 1. null, undefined and the empty string are all treated as "not set" and only equal each other.
// 2. If both sides parse as finite numbers they compare numerically ("10" equals 10, "9" is less than 10).
// 3. Booleans compare against the strings "true" and "false" case-insensitively.
// 4. Ordered comparisons fall back to ISO date parsing when either side is not numeric.
// 5. Everything else compares as trimmed strings. eq is case-sensitive, contains and starts_with are not.

export function isUnset(value: unknown): boolean {
  return (
    value === null ||
    value === undefined ||
    (typeof value === 'string' && value.trim().length === 0) ||
    (Array.isArray(value) && value.length === 0)
  );
}

export function toNumber(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'boolean') {
    return value ? 1 : 0;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function toTimestamp(value: unknown): number | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.getTime();
  }
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value)) {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

export function toText(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'object') {
    return JSON.stringify(value);
  }
  return String(value).trim();
}

export function looseEquals(left: unknown, right: unknown): boolean {
  if (isUnset(left) || isUnset(right)) {
    return isUnset(left) && isUnset(right);
  }
  const leftNumber = toNumber(left);
  const rightNumber = toNumber(right);
  if (leftNumber !== null && rightNumber !== null) {
    return leftNumber === rightNumber;
  }
  if (typeof left === 'boolean' || typeof right === 'boolean') {
    return toText(left).toLowerCase() === toText(right).toLowerCase();
  }
  return toText(left) === toText(right);
}

export function compareOrdered(left: unknown, right: unknown): number | null {
  const leftNumber = toNumber(left);
  const rightNumber = toNumber(right);
  if (leftNumber !== null && rightNumber !== null) {
    return Math.sign(leftNumber - rightNumber);
  }
  const leftTime = toTimestamp(left);
  const rightTime = toTimestamp(right);
  if (leftTime !== null && rightTime !== null) {
    return Math.sign(leftTime - rightTime);
  }
  return null;
}

export function contains(left: unknown, right: unknown): boolean {
  if (Array.isArray(left)) {
    return left.some((item) => looseEquals(item, right));
  }
  if (isUnset(left)) {
    return false;
  }
  return toText(left).toLowerCase().includes(toText(right).toLowerCase());
}

export function startsWith(left: unknown, right: unknown): boolean {
  if (isUnset(left)) {
    return false;
  }
  return toText(left).toLowerCase().startsWith(toText(right).toLowerCase());
}

export function toList(value: unknown): unknown[] {
  if (Array.isArray(value)) {
    return value;
  }
  if (typeof value === 'string') {
    return value
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
  }
  return isUnset(value) ? [] : [value];
}

export function inList(left: unknown, right: unknown): boolean {
  return toList(right).some((candidate) => looseEquals(left, candidate));
}

export function hasTag(tags: unknown, tag: unknown): boolean {
  if (!Array.isArray(tags)) {
    return false;
  }
  const wanted = toText(tag).toLowerCase();
  return tags.some((candidate) => toText(candidate).toLowerCase() === wanted);
}

// Patterns are bounded in length and may not use constructs that lead to catastrophic backtracking:
// back references, lookarounds and quantified groups that themselves contain quantifiers.
export function isSafeRegexPattern(pattern: string): boolean {
  if (pattern.length === 0 || pattern.length > MAX_REGEX_PATTERN_LENGTH) {
    return false;
  }
  if (/\\[1-9]/.test(pattern) || /\(\?<?[=!]/.test(pattern)) {
    return false;
  }
  let depth = 0;
  const quantifierInGroup: boolean[] = [];
  for (let i = 0; i < pattern.length; i += 1) {
    const char = pattern[i];
    if (char === '\\') {
      i += 1;
      continue;
    }
    if (char === '(') {
      depth += 1;
      quantifierInGroup[depth] = false;
    } else if (char === ')') {
      const inner = quantifierInGroup[depth] ?? false;
      depth = Math.max(0, depth - 1);
      const next = pattern[i + 1];
      if (inner && (next === '+' || next === '*' || next === '{')) {
        return false;
      }
      if (inner && depth > 0) {
        quantifierInGroup[depth] = true;
      }
    } else if (char === '+' || char === '*' || char === '{') {
      if (depth > 0) {
        quantifierInGroup[depth] = true;
      }
    }
  }
  return true;
}

export function matchesRegex(left: unknown, pattern: unknown): boolean {
  const source = toText(pattern);
  if (!isSafeRegexPattern(source) || isUnset(left)) {
    return false;
  }
  const input = toText(left).slice(0, MAX_REGEX_INPUT_LENGTH);
  try {
    return new RegExp(source, 'i').test(input);
  } catch {
    return false;
  }
}
