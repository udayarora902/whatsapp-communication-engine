import { TemplateComponentInput } from '../messaging/messaging.contracts';

export interface TemplateVariable {
  component: 'header' | 'body' | 'button';
  name: string;
  index?: number;
}

interface ComponentRecord {
  type?: string;
  format?: string;
  text?: string;
  url?: string;
  buttons?: ComponentRecord[];
}

const VARIABLE_PATTERN = /{{\s*([a-zA-Z0-9_]+)\s*}}/g;

function asComponents(components: unknown): ComponentRecord[] {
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

// Extracts the placeholders a template expects, grouped by the component that carries them.
// Meta numbers placeholders ({{1}}, {{2}}) but named placeholders are tolerated as well.
export function extractTemplateVariables(components: unknown): TemplateVariable[] {
  const out: TemplateVariable[] = [];
  for (const component of asComponents(components)) {
    const type = component.type?.toUpperCase();
    if (type === 'HEADER' && (component.format ?? 'TEXT').toUpperCase() === 'TEXT') {
      variablesInText(component.text).forEach((name) => out.push({ component: 'header', name }));
    } else if (type === 'BODY') {
      variablesInText(component.text).forEach((name) => out.push({ component: 'body', name }));
    } else if (type === 'BUTTONS') {
      (component.buttons ?? []).forEach((button, index) => {
        variablesInText(button.url).forEach((name) =>
          out.push({ component: 'button', name, index }),
        );
      });
    }
  }
  return out;
}

export interface TemplateValidationResult {
  ok: boolean;
  errors: string[];
}

const MEDIA_FORMATS = new Set(['IMAGE', 'VIDEO', 'DOCUMENT']);

// Pure check used before a template message is enqueued. It compares the parameters the caller
// supplies with what the stored components require so Meta error 132000 is caught locally.
export function validateTemplateParameters(
  components: unknown,
  input: TemplateComponentInput[] | undefined,
): TemplateValidationResult {
  const errors: string[] = [];
  const supplied = input ?? [];
  const stored = asComponents(components);
  const bodyExpected = variablesInText(
    stored.find((c) => c.type?.toUpperCase() === 'BODY')?.text,
  ).length;
  const bodyGiven = supplied.find((c) => c.type === 'body')?.parameters.length ?? 0;
  if (bodyExpected !== bodyGiven) {
    errors.push(`Body expects ${bodyExpected} parameter(s) but ${bodyGiven} were provided`);
  }

  const header = stored.find((c) => c.type?.toUpperCase() === 'HEADER');
  const headerGiven = supplied.find((c) => c.type === 'header')?.parameters ?? [];
  const headerFormat = header?.format?.toUpperCase() ?? 'TEXT';
  if (header && MEDIA_FORMATS.has(headerFormat)) {
    const expectedType = headerFormat.toLowerCase();
    if (headerGiven.length !== 1 || headerGiven[0].type !== expectedType) {
      errors.push(`Header expects exactly one ${expectedType} parameter`);
    }
  } else {
    const headerExpected = header ? variablesInText(header.text).length : 0;
    if (headerExpected !== headerGiven.length) {
      errors.push(
        `Header expects ${headerExpected} parameter(s) but ${headerGiven.length} were provided`,
      );
    }
  }

  const buttons = stored.find((c) => c.type?.toUpperCase() === 'BUTTONS')?.buttons ?? [];
  buttons.forEach((button, index) => {
    const needed = variablesInText(button.url).length;
    if (needed === 0) {
      return;
    }
    const given = supplied.find((c) => c.type === 'button' && (c.index ?? 0) === index);
    if (!given || given.parameters.length !== needed) {
      errors.push(`Button ${index} expects ${needed} url parameter(s)`);
    }
  });

  for (const component of supplied) {
    if (component.type === 'button' && (component.index ?? 0) >= Math.max(buttons.length, 1)) {
      errors.push(`Button index ${component.index} does not exist on this template`);
    }
  }
  return { ok: errors.length === 0, errors };
}

export function assertTemplateComponentsShape(components: unknown): string[] {
  const errors: string[] = [];
  const list = asComponents(components);
  if (list.length === 0) {
    errors.push('components must be a non empty array');
    return errors;
  }
  const bodies = list.filter((c) => c.type?.toUpperCase() === 'BODY');
  if (bodies.length !== 1) {
    errors.push('exactly one BODY component is required');
  } else if (!bodies[0].text || bodies[0].text.length > 1024) {
    errors.push('BODY text is required and must be at most 1024 characters');
  }
  const headers = list.filter((c) => c.type?.toUpperCase() === 'HEADER');
  if (headers.length > 1) {
    errors.push('at most one HEADER component is allowed');
  }
  if (headers[0]?.format?.toUpperCase() === 'TEXT' && (headers[0].text?.length ?? 0) > 60) {
    errors.push('HEADER text must be at most 60 characters');
  }
  return errors;
}
