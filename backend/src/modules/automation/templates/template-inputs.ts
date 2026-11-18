import { validate as isUuid } from 'uuid';
import { ValidationDomainError } from '../../../common/errors/domain.errors';
import { parseCronExpression } from '../triggers/cron-matcher';
import { TemplateInputs, TemplateInputSpec } from './template.types';

function coerce(spec: TemplateInputSpec, value: unknown): string | number | null {
  switch (spec.type) {
    case 'integer':
    case 'number': {
      const parsed = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
      if (typeof parsed !== 'number' || !Number.isFinite(parsed)) return null;
      if (spec.type === 'integer' && !Number.isInteger(parsed)) return null;
      if (spec.min !== undefined && parsed < spec.min) return null;
      if (spec.max !== undefined && parsed > spec.max) return null;
      return parsed;
    }
    case 'uuid':
      return typeof value === 'string' && isUuid(value) ? value : null;
    case 'cron':
      return typeof value === 'string' && parseCronExpression(value) ? value.trim() : null;
    default:
      return typeof value === 'string' && value.trim().length > 0 && value.length <= 512
        ? value.trim()
        : null;
  }
}

function describe(spec: TemplateInputSpec): string {
  if (spec.type === 'integer' || spec.type === 'number') {
    return `${spec.key} must be a ${spec.type} between ${spec.min ?? '-inf'} and ${spec.max ?? 'inf'}`;
  }
  if (spec.type === 'uuid') return `${spec.key} must be a UUID`;
  if (spec.type === 'cron') return `${spec.key} must be a five field cron expression`;
  return `${spec.key} must be a non empty string of at most 512 characters`;
}

// Validates install inputs against the template's declared inputs, applies defaults and rejects
// keys the template does not know so typos surface instead of silently using a default.
export function resolveTemplateInputs(
  specs: TemplateInputSpec[],
  raw: Record<string, unknown> = {},
): TemplateInputs {
  const errors: string[] = [];
  const known = new Set(specs.map((spec) => spec.key));
  for (const key of Object.keys(raw)) {
    if (!known.has(key)) errors.push(`${key} is not an input of this template`);
  }
  const resolved: TemplateInputs = {};
  for (const spec of specs) {
    const value = raw[spec.key];
    if (value === undefined || value === null || value === '') {
      if (spec.required && spec.default === undefined) {
        errors.push(`${spec.key} is required`);
      }
      resolved[spec.key] = spec.default;
      continue;
    }
    const coerced = coerce(spec, value);
    if (coerced === null) {
      errors.push(describe(spec));
    } else {
      resolved[spec.key] = coerced;
    }
  }
  if (errors.length > 0) {
    throw new ValidationDomainError('Template inputs are invalid', { errors });
  }
  return resolved;
}
