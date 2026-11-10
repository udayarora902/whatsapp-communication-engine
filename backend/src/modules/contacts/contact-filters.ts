import { AttributeType, ContactAttributeDefinition, OptInStatus, Prisma } from '@prisma/client';
import { toInternationalForm } from './contact-phone';

export interface ContactFilters {
  search?: string;
  tagIds?: string[];
  optInStatus?: OptInStatus;
  createdFrom?: Date;
  createdTo?: Date;
  updatedFrom?: Date;
  updatedTo?: Date;
  attributeKey?: string;
  attributeValue?: string;
  includeDeleted?: boolean;
}

// The attribute value arrives as a query string. Coercing it through the definition type lets
// JSON equality match numbers and booleans stored by the API rather than their text forms.
function coerceFilterValue(
  definitions: ContactAttributeDefinition[],
  key: string,
  raw: string,
): Prisma.InputJsonValue {
  const definition = definitions.find((d) => d.key === key);
  if (definition?.type === AttributeType.NUMBER) {
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : raw;
  }
  if (definition?.type === AttributeType.BOOLEAN) {
    if (raw === 'true') return true;
    if (raw === 'false') return false;
  }
  return raw;
}

export function buildContactWhere(
  organizationId: string,
  filters: ContactFilters,
  definitions: ContactAttributeDefinition[] = [],
): Prisma.ContactWhereInput {
  const and: Prisma.ContactWhereInput[] = [{ organizationId }];
  if (!filters.includeDeleted) {
    and.push({ deletedAt: null });
  }
  if (filters.search) {
    const term = filters.search.trim();
    and.push({
      OR: [
        { fullName: { contains: term, mode: 'insensitive' } },
        { firstName: { contains: term, mode: 'insensitive' } },
        { lastName: { contains: term, mode: 'insensitive' } },
        { phoneE164: { contains: toInternationalForm(term) } },
        { email: { contains: term, mode: 'insensitive' } },
      ],
    });
  }
  if (filters.tagIds && filters.tagIds.length > 0) {
    and.push({ tagAssignments: { some: { tagId: { in: filters.tagIds } } } });
  }
  if (filters.optInStatus) {
    and.push({ optInStatus: filters.optInStatus });
  }
  if (filters.createdFrom || filters.createdTo) {
    and.push({ createdAt: { gte: filters.createdFrom, lte: filters.createdTo } });
  }
  if (filters.updatedFrom || filters.updatedTo) {
    and.push({ updatedAt: { gte: filters.updatedFrom, lte: filters.updatedTo } });
  }
  if (filters.attributeKey && filters.attributeValue !== undefined) {
    and.push({
      attributes: {
        path: [filters.attributeKey],
        equals: coerceFilterValue(definitions, filters.attributeKey, filters.attributeValue),
      },
    });
  }
  return { AND: and };
}

export const CONTACT_LIST_INCLUDE = {
  tagAssignments: { include: { tag: { select: { id: true, name: true, color: true } } } },
} satisfies Prisma.ContactInclude;

export type ContactWithTags = Prisma.ContactGetPayload<{ include: typeof CONTACT_LIST_INCLUDE }>;

export function presentContact<T extends ContactWithTags>(contact: T) {
  const { tagAssignments, ...rest } = contact;
  return { ...rest, tags: tagAssignments.map((a) => a.tag) };
}
