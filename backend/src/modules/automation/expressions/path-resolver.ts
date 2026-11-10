const PATH_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$-]*(\.[A-Za-z0-9_$-]+)*$/;

// Prototype keys are rejected so a tenant supplied path can never walk into Object internals.
const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);

export function isValidPath(path: unknown): path is string {
  if (typeof path !== 'string' || path.length === 0 || path.length > 200) {
    return false;
  }
  if (!PATH_PATTERN.test(path)) {
    return false;
  }
  return !path.split('.').some((segment) => FORBIDDEN_SEGMENTS.has(segment));
}

// Resolves a dotted path against a plain object graph. Numeric segments index arrays. Missing
// intermediate values resolve to undefined instead of throwing.
export function resolvePath(root: unknown, path: string): unknown {
  if (!isValidPath(path)) {
    return undefined;
  }
  let current: unknown = root;
  for (const segment of path.split('.')) {
    if (current === null || current === undefined) {
      return undefined;
    }
    if (Array.isArray(current)) {
      const index = Number(segment);
      current = Number.isInteger(index) ? current[index] : undefined;
      continue;
    }
    if (typeof current !== 'object') {
      return undefined;
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}
