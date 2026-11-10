// Minimal JSON path resolver for tenant supplied mappings. It supports a leading "$", dot
// segments and bracket segments with numeric indexes or quoted keys. Anything more complex
// (filters, wildcards, recursion) is deliberately out of scope so mappings stay predictable.

export function parsePath(path: string): string[] {
  const segments: string[] = [];
  let i = 0;
  if (path.startsWith('$')) {
    i = 1;
  }
  while (i < path.length) {
    const char = path[i];
    if (char === '.') {
      i += 1;
      continue;
    }
    if (char === '[') {
      const close = path.indexOf(']', i);
      if (close === -1) {
        throw new Error(`Unterminated bracket in path ${path}`);
      }
      let inner = path.slice(i + 1, close).trim();
      if (
        (inner.startsWith("'") && inner.endsWith("'")) ||
        (inner.startsWith('"') && inner.endsWith('"'))
      ) {
        inner = inner.slice(1, -1);
      }
      segments.push(inner);
      i = close + 1;
      continue;
    }
    let end = i;
    while (end < path.length && path[end] !== '.' && path[end] !== '[') {
      end += 1;
    }
    segments.push(path.slice(i, end));
    i = end;
  }
  return segments;
}

export function resolvePath(input: unknown, path: string | undefined): unknown {
  if (!path) {
    return undefined;
  }
  let current: unknown = input;
  for (const segment of parsePath(path)) {
    if (current === null || current === undefined) {
      return undefined;
    }
    if (Array.isArray(current)) {
      const index = Number(segment);
      if (!Number.isInteger(index)) {
        return undefined;
      }
      current = current[index];
      continue;
    }
    if (typeof current !== 'object') {
      return undefined;
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

export function resolveString(input: unknown, path: string | undefined): string | undefined {
  const value = resolvePath(input, path);
  if (typeof value === 'string') {
    return value.length > 0 ? value : undefined;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return undefined;
}

export function resolveNumber(input: unknown, path: string | undefined): number | undefined {
  const value = resolvePath(input, path);
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string') {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}
