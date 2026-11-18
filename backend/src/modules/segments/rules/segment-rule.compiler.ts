import { OptInStatus, Prisma } from '@prisma/client';
import { validate as isUuid } from 'uuid';
import { compileEngagement, compileLastClicked } from './segment-engagement';
import { FIELD_KINDS, RuleCondition, RuleGroup, SegmentRules } from './segment-rule.types';

export interface CompileContext {
  organizationId: string;
  now?: Date;
}

const DAY_MS = 24 * 60 * 60 * 1000;

// Prisma 6 builds contains and starts_with as LIKE/ILIKE patterns without escaping the value, so
// a rule value of "50%" would act as a wildcard. Backslash is the Postgres default LIKE escape.
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

// Rules compile to a Prisma where tree so the same filter drives counts, previews and campaign
// audience resolution. The caller adds tenant and deletion filters around the result.
export function compileSegmentRules(
  rules: SegmentRules,
  context: CompileContext,
): Prisma.ContactWhereInput {
  const compiled = compileGroup(rules, context);
  return compiled ?? {};
}

function compileGroup(group: RuleGroup, context: CompileContext): Prisma.ContactWhereInput | null {
  const parts: Prisma.ContactWhereInput[] = group.conditions.map((c) =>
    compileCondition(c, context),
  );
  for (const child of group.groups ?? []) {
    const compiled = compileGroup(child, context);
    if (compiled) {
      parts.push(compiled);
    }
  }
  if (parts.length === 0) {
    return null;
  }
  if (parts.length === 1) {
    return parts[0];
  }
  return group.combinator === 'or' ? { OR: parts } : { AND: parts };
}

export function compileCondition(
  condition: RuleCondition,
  context: CompileContext,
): Prisma.ContactWhereInput {
  const kind = FIELD_KINDS[condition.field];
  switch (kind) {
    case 'string':
      return { [condition.field]: compileStringFilter(condition) } as Prisma.ContactWhereInput;
    case 'enum':
      return { optInStatus: compileEnumFilter(condition) };
    case 'number':
      return { [condition.field]: compileNumberFilter(condition) } as Prisma.ContactWhereInput;
    case 'date':
      return {
        [condition.field]: compileDateFilter(condition, context.now ?? new Date()),
      } as Prisma.ContactWhereInput;
    case 'tag':
      return compileTagFilter(condition, context.organizationId);
    case 'attribute':
      return compileAttributeFilter(condition);
    case 'engagement':
      return compileEngagement(condition, context.organizationId, context.now ?? new Date());
    case 'click':
      return compileLastClicked(condition, context.organizationId, context.now ?? new Date());
    default:
      return {};
  }
}

function compileStringFilter(
  condition: RuleCondition,
): Prisma.StringNullableFilter | null | Record<string, unknown> {
  const value = condition.value as string | string[];
  switch (condition.operator) {
    case 'eq':
      return { equals: value as string, mode: 'insensitive' };
    case 'neq':
      return { not: value as string, mode: 'insensitive' };
    case 'contains':
      return { contains: escapeLike(value as string), mode: 'insensitive' };
    case 'starts_with':
      return { startsWith: escapeLike(value as string), mode: 'insensitive' };
    case 'in':
      return { in: value as string[], mode: 'insensitive' };
    case 'not_in':
      return { notIn: value as string[], mode: 'insensitive' };
    case 'is_set':
      return { not: null };
    case 'is_not_set':
      return null;
    default:
      return {};
  }
}

function compileEnumFilter(condition: RuleCondition): Prisma.EnumOptInStatusFilter {
  switch (condition.operator) {
    case 'eq':
      return { equals: condition.value as OptInStatus };
    case 'neq':
      return { not: condition.value as OptInStatus };
    case 'in':
      return { in: condition.value as OptInStatus[] };
    case 'not_in':
      return { notIn: condition.value as OptInStatus[] };
    default:
      return {};
  }
}

function compileNumberFilter(condition: RuleCondition): Record<string, unknown> {
  const value = condition.value as number | number[];
  switch (condition.operator) {
    case 'eq':
      return { equals: value };
    case 'neq':
      return { not: value };
    case 'gt':
      return { gt: value };
    case 'gte':
      return { gte: value };
    case 'lt':
      return { lt: value };
    case 'lte':
      return { lte: value };
    case 'between': {
      const [from, to] = value as number[];
      return { gte: from, lte: to };
    }
    case 'in':
      return { in: value as number[] };
    case 'not_in':
      return { notIn: value as number[] };
    default:
      return {};
  }
}

function compileDateFilter(
  condition: RuleCondition,
  now: Date,
): Prisma.DateTimeNullableFilter | null {
  const value = condition.value;
  switch (condition.operator) {
    case 'gt':
      return { gt: new Date(value as string) };
    case 'gte':
      return { gte: new Date(value as string) };
    case 'lt':
      return { lt: new Date(value as string) };
    case 'lte':
      return { lte: new Date(value as string) };
    case 'between': {
      const [from, to] = value as string[];
      return { gte: new Date(from), lte: new Date(to) };
    }
    case 'is_set':
      return { not: null };
    case 'is_not_set':
      return null;
    case 'within_days':
      return { gte: new Date(now.getTime() - (value as number) * DAY_MS) };
    case 'older_than_days':
      return { lt: new Date(now.getTime() - (value as number) * DAY_MS) };
    default:
      return {};
  }
}

// Tag values accept either the tag id or its name so rules written in a UI and rules written by
// hand both work. Names are matched inside the organization.
function compileTagFilter(
  condition: RuleCondition,
  organizationId: string,
): Prisma.ContactWhereInput {
  const value = String(condition.value);
  const match: Prisma.ContactTagAssignmentWhereInput = isUuid(value)
    ? { tagId: value }
    : { tag: { organizationId, name: value } };
  return condition.operator === 'has_tag'
    ? { tagAssignments: { some: match } }
    : { tagAssignments: { none: match } };
}

function compileAttributeFilter(condition: RuleCondition): Prisma.ContactWhereInput {
  const path = [condition.attributeKey as string];
  const value = condition.value as Prisma.InputJsonValue | Array<string | number>;
  const json = (filter: Omit<Prisma.JsonFilter, 'path'>): Prisma.ContactWhereInput => ({
    attributes: { path, ...filter } as Prisma.JsonFilter,
  });
  switch (condition.operator) {
    case 'eq':
      return json({ equals: value as Prisma.InputJsonValue });
    case 'neq':
      return {
        OR: [json({ not: value as Prisma.InputJsonValue }), json({ equals: Prisma.DbNull })],
      };
    // Prisma renders insensitive JSON string filters as ILIKE on the extracted text value
    // (attributes #>> path), so "Gold" matches "gold" and "GOLDEN" like the column filters do.
    case 'contains':
      return json({ string_contains: escapeLike(String(value)), mode: 'insensitive' });
    case 'starts_with':
      return json({ string_starts_with: escapeLike(String(value)), mode: 'insensitive' });
    case 'in':
      return { OR: (value as Array<string | number>).map((v) => json({ equals: v })) };
    case 'not_in':
      return { AND: (value as Array<string | number>).map((v) => json({ not: v })) };
    case 'gt':
      return json({ gt: value as number });
    case 'gte':
      return json({ gte: value as number });
    case 'lt':
      return json({ lt: value as number });
    case 'lte':
      return json({ lte: value as number });
    case 'between': {
      const [from, to] = value as number[];
      return json({ gte: from, lte: to });
    }
    case 'is_set':
      return { NOT: { OR: [json({ equals: Prisma.DbNull }), json({ equals: Prisma.JsonNull })] } };
    case 'is_not_set':
      return { OR: [json({ equals: Prisma.DbNull }), json({ equals: Prisma.JsonNull })] };
    default:
      return {};
  }
}
