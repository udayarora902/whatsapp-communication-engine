import {
  JsonSchemaLite,
  JsonSchemaLiteProperty,
  JsonSchemaLiteType,
} from '../llm/llm-provider.interface';

export type SchemaValidationResult =
  { ok: true; value: Record<string, unknown> } | { ok: false; errors: string[] };

const ALLOWED_TYPES: JsonSchemaLiteType[] = ['string', 'number', 'boolean', 'integer'];

function matchesType(value: unknown, type: JsonSchemaLiteType): boolean {
  switch (type) {
    case 'string':
      return typeof value === 'string';
    case 'boolean':
      return typeof value === 'boolean';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    default:
      return false;
  }
}

// Validates a tool input against the small schema subset the catalog uses. Unknown keys are
// rejected unless the schema opts in, because tool handlers pass inputs on to external systems.
export function validateJsonSchemaLite(
  schema: JsonSchemaLite,
  input: unknown,
): SchemaValidationResult {
  const errors: string[] = [];
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return { ok: false, errors: ['input must be an object'] };
  }
  const record = input as Record<string, unknown>;
  for (const key of schema.required ?? []) {
    if (record[key] === undefined || record[key] === null) {
      errors.push(`missing required property "${key}"`);
    }
  }
  for (const [key, value] of Object.entries(record)) {
    if (value === undefined || value === null) {
      continue;
    }
    const property = schema.properties[key];
    if (!property) {
      if (schema.additionalProperties !== true) {
        errors.push(`unknown property "${key}"`);
      }
      continue;
    }
    if (!matchesType(value, property.type)) {
      errors.push(`property "${key}" must be of type ${property.type}`);
      continue;
    }
    if (property.enum && !property.enum.includes(value as string | number)) {
      errors.push(`property "${key}" must be one of ${property.enum.map(String).join(', ')}`);
    }
  }
  if (errors.length > 0) {
    return { ok: false, errors };
  }
  const value: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(record)) {
    if (v !== undefined && v !== null) {
      value[key] = v;
    }
  }
  return { ok: true, value };
}

function isProperty(value: unknown): value is JsonSchemaLiteProperty {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const p = value as Record<string, unknown>;
  if (!ALLOWED_TYPES.includes(p.type as JsonSchemaLiteType)) {
    return false;
  }
  if (p.description !== undefined && typeof p.description !== 'string') {
    return false;
  }
  if (p.enum !== undefined) {
    if (!Array.isArray(p.enum) || p.enum.length === 0) {
      return false;
    }
    if (!p.enum.every((e) => typeof e === 'string' || typeof e === 'number')) {
      return false;
    }
  }
  return true;
}

// Type guard used when a tenant supplies a schema override through the API.
export function isJsonSchemaLite(value: unknown): value is JsonSchemaLite {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const s = value as Record<string, unknown>;
  if (s.type !== 'object' || typeof s.properties !== 'object' || s.properties === null) {
    return false;
  }
  const properties = s.properties as Record<string, unknown>;
  if (Object.keys(properties).length > 50 || !Object.values(properties).every(isProperty)) {
    return false;
  }
  if (s.required !== undefined) {
    if (
      !Array.isArray(s.required) ||
      !s.required.every((r) => typeof r === 'string' && r in properties)
    ) {
      return false;
    }
  }
  return s.additionalProperties === undefined || typeof s.additionalProperties === 'boolean';
}
