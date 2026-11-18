// Shared helpers for reading stored Meta template components, which are untyped JSON.
export interface ComponentRecord {
  type?: string;
  format?: string;
  text?: string;
  url?: string;
  buttons?: ComponentRecord[];
  cards?: Array<{ components?: ComponentRecord[] }>;
  limited_time_offer?: { text?: string; has_expiration?: boolean };
}

const VARIABLE_PATTERN = /{{\s*([a-zA-Z0-9_]+)\s*}}/g;

export function asComponents(components: unknown): ComponentRecord[] {
  return Array.isArray(components)
    ? components.filter((c): c is ComponentRecord => !!c && typeof c === 'object')
    : [];
}

export function variablesInText(text: string | undefined): string[] {
  if (!text) {
    return [];
  }
  return Array.from(new Set(Array.from(text.matchAll(VARIABLE_PATTERN), (m) => m[1])));
}
