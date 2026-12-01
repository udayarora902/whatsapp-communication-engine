import { renderTemplate } from '../../common/utils/template-render';
import { TemplateComponentInput } from '../messaging/messaging.contracts';
import { buildCarouselComponent } from './campaign-carousel';

export type VariableMapping = Record<string, string>;
export type RenderedVariables = Record<string, string>;

// Shape of MessageTemplate.components as synced from Meta: an array of typed components.
export interface TemplateComponentDefinition {
  type: string;
  format?: string;
  text?: string;
}

// MessageTemplate.variables is written by extractTemplateVariables in the templates domain as
// objects { component: 'header' | 'body' | 'button', name, index? }. Older rows hold plain names
// or { name, position } objects, which are treated as body variables.
export type TemplateVariableDefinition =
  | string
  | { name: string; position?: number; component?: 'header' | 'body' | 'button'; index?: number };

interface NormalizedVariable {
  component: 'header' | 'body' | 'button';
  name: string;
  index?: number;
}

function normalizeVariables(variables: unknown): NormalizedVariable[] {
  if (!Array.isArray(variables)) {
    return [];
  }
  const out: NormalizedVariable[] = [];
  for (const raw of variables as TemplateVariableDefinition[]) {
    if (typeof raw === 'string' && raw.length > 0) {
      out.push({ component: 'body', name: raw });
    } else if (raw && typeof raw === 'object' && typeof raw.name === 'string' && raw.name) {
      out.push({ component: raw.component ?? 'body', name: raw.name, index: raw.index });
    }
  }
  return out;
}

// Meta placeholders are positional, so numeric names are sent in numeric order even when the
// template text mentions {{2}} before {{1}}. Named placeholders keep their declared order.
function positional(names: string[]): string[] {
  const unique = Array.from(new Set(names));
  return unique.every((n) => /^\d+$/.test(n))
    ? unique.sort((a, b) => Number(a) - Number(b))
    : unique;
}

// Renders every mapping entry against the contact template context. A mapping value is either a
// Handlebars expression such as "{{customer.first_name}}" or a literal, which renders to itself.
// Rendering failures degrade to an empty string so one bad expression does not block a campaign.
export function renderVariables(
  mapping: VariableMapping | null | undefined,
  context: Record<string, unknown>,
): RenderedVariables {
  const out: RenderedVariables = {};
  for (const [name, expression] of Object.entries(mapping ?? {})) {
    if (typeof expression !== 'string') {
      out[name] = '';
      continue;
    }
    try {
      out[name] = renderTemplate(expression, context).trim();
    } catch {
      out[name] = '';
    }
  }
  return out;
}

// Body placeholder names in send order, taken from MessageTemplate.variables when present.
export function templateVariableNames(variables: unknown, fallback: VariableMapping): string[] {
  const all = normalizeVariables(variables);
  if (all.length > 0) {
    return positional(all.filter((v) => v.component === 'body').map((v) => v.name));
  }
  return Object.keys(fallback).filter((key) => !key.includes('.'));
}

// Body placeholders a stored template expects. The mapping keys are only a last resort for rows
// without stored variables or components; otherwise a template whose body has no placeholders,
// such as an A/B variant inheriting the campaign mapping, would be sent surplus parameters.
function bodyVariableNames(components: unknown, variables: unknown, mapping: VariableMapping) {
  const declared = templateVariableNames(variables, {});
  if (declared.length > 0) {
    return declared;
  }
  const body = findComponent(components, 'BODY');
  if (body) {
    const names = Array.from(body.text?.matchAll(/{{\s*([a-zA-Z0-9_]+)\s*}}/g) ?? [], (m) => m[1]);
    return positional(names);
  }
  return templateVariableNames(variables, mapping);
}

// Header text placeholders read the mapping entry header.<name>; button url placeholders read
// button.<index>.<name>. Both live in the same flat mapping as body variables.
function headerTextNames(variables: unknown): string[] {
  return positional(
    normalizeVariables(variables)
      .filter((v) => v.component === 'header')
      .map((v) => v.name),
  );
}

function buttonVariables(variables: unknown): Map<number, string[]> {
  const byIndex = new Map<number, string[]>();
  for (const v of normalizeVariables(variables)) {
    if (v.component === 'button') {
      const index = v.index ?? 0;
      byIndex.set(index, [...(byIndex.get(index) ?? []), v.name]);
    }
  }
  return byIndex;
}

function headerMediaType(format: string | undefined): 'image' | 'video' | 'document' | null {
  switch ((format ?? '').toUpperCase()) {
    case 'IMAGE':
      return 'image';
    case 'VIDEO':
      return 'video';
    case 'DOCUMENT':
      return 'document';
    default:
      return null;
  }
}

export function findComponent(
  components: unknown,
  type: string,
): TemplateComponentDefinition | undefined {
  if (!Array.isArray(components)) {
    return undefined;
  }
  return (components as TemplateComponentDefinition[]).find(
    (c) => typeof c?.type === 'string' && c.type.toUpperCase() === type,
  );
}

export function templateHasMediaHeader(components: unknown): boolean {
  return headerMediaType(findComponent(components, 'HEADER')?.format) !== null;
}

// Builds the provider agnostic component list that MessagingService expects. Body parameters are
// emitted in the order declared by the template so positional placeholders line up. A media
// header carries a signed URL that the provider sends as the media link.
export function buildTemplateComponents(input: {
  components: unknown;
  variables: unknown;
  rendered: RenderedVariables;
  mapping: VariableMapping;
  mediaUrl?: string | null;
  cardMediaUrls?: Record<number, string>;
}): TemplateComponentInput[] {
  const out: TemplateComponentInput[] = [];
  const header = findComponent(input.components, 'HEADER');
  const mediaType = headerMediaType(header?.format);
  if (header && mediaType && input.mediaUrl) {
    out.push({ type: 'header', parameters: [{ type: mediaType, value: input.mediaUrl }] });
  }
  const headerNames = header && !mediaType ? headerTextNames(input.variables) : [];
  if (headerNames.length > 0) {
    out.push({
      type: 'header',
      parameters: headerNames.map((name) => ({
        type: 'text' as const,
        value: input.rendered[`header.${name}`] ?? '',
      })),
    });
  }
  const names = bodyVariableNames(input.components, input.variables, input.mapping);
  if (names.length > 0) {
    out.push({
      type: 'body',
      parameters: names.map((name) => ({
        type: 'text' as const,
        value: input.rendered[name] ?? '',
      })),
    });
  }
  for (const [index, names] of buttonVariables(input.variables)) {
    out.push({
      type: 'button',
      subType: 'url',
      index,
      parameters: positional(names).map((name) => ({
        type: 'text' as const,
        value: input.rendered[`button.${index}.${name}`] ?? '',
      })),
    });
  }
  const carousel = buildCarouselComponent(
    input.components,
    input.rendered,
    input.cardMediaUrls ?? {},
  );
  if (carousel) {
    out.push(carousel);
  }
  return out;
}

// Produces a human readable preview of the template body with positional placeholders replaced.
export function renderBodyPreview(
  components: unknown,
  variables: unknown,
  rendered: RenderedVariables,
  mapping: VariableMapping,
): string | null {
  const body = findComponent(components, 'BODY');
  if (!body?.text) {
    return null;
  }
  const names = bodyVariableNames(components, variables, mapping);
  return body.text.replace(/{{\s*([a-zA-Z0-9_.]+)\s*}}/g, (match, token: string) => {
    const index = Number.parseInt(token, 10);
    if (Number.isInteger(index) && index >= 1 && index <= names.length) {
      return rendered[names[index - 1]] ?? '';
    }
    return rendered[token] ?? match;
  });
}

// Campaigns without a template (allowed on MOCK channels only) send a plain text message. The
// text comes from the "body" mapping entry, falling back to "text", then to all rendered values.
export function buildTextBody(rendered: RenderedVariables): string {
  if (rendered.body) {
    return rendered.body;
  }
  if (rendered.text) {
    return rendered.text;
  }
  return Object.values(rendered)
    .filter((v) => v.length > 0)
    .join(' ');
}
