import { renderTemplate } from '../../../common/utils/template-render';
import { EvaluationContext } from '../expressions/condition.types';

const TEMPLATE_MARKER = '{{';

// Renders a string through Handlebars only when it contains a template expression, so plain
// values are returned untouched and never go through the compile cache.
export function renderString(value: string, ctx: EvaluationContext): string {
  if (!value.includes(TEMPLATE_MARKER)) {
    return value;
  }
  return renderTemplate(value, ctx as unknown as Record<string, unknown>);
}

// Deep renders strings inside objects and arrays. Non string leaves are kept as they are so
// numbers and booleans configured by the tenant survive the round trip.
export function renderValue(value: unknown, ctx: EvaluationContext): unknown {
  if (typeof value === 'string') {
    return renderString(value, ctx);
  }
  if (Array.isArray(value)) {
    return value.map((item) => renderValue(item, ctx));
  }
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      out[key] = renderValue(item, ctx);
    }
    return out;
  }
  return value;
}

export function renderRecord(
  value: Record<string, unknown> | undefined,
  ctx: EvaluationContext,
): Record<string, unknown> {
  return (renderValue(value ?? {}, ctx) as Record<string, unknown>) ?? {};
}
