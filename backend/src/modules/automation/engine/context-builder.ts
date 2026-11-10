import { Injectable } from '@nestjs/common';
import { Contact } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { EvaluationContext } from '../expressions/condition.types';
import { ExecutionSnapshot } from './node-handler.interface';

export type ContactWithTags = Contact & { tags: string[] };

// Converts a contact row into a plain object safe for conditions and templates. Decimal and Date
// values become strings so Handlebars and the evaluator see stable JSON compatible types.
export function contactToEvaluation(
  contact: ContactWithTags | null,
): Record<string, unknown> | null {
  if (!contact) {
    return null;
  }
  return {
    id: contact.id,
    phoneE164: contact.phoneE164,
    waId: contact.waId,
    email: contact.email,
    firstName: contact.firstName,
    lastName: contact.lastName,
    fullName: contact.fullName ?? [contact.firstName, contact.lastName].filter(Boolean).join(' '),
    externalId: contact.externalId,
    source: contact.source,
    locale: contact.locale,
    timezone: contact.timezone,
    city: contact.city,
    country: contact.country,
    attributes: (contact.attributes ?? {}) as Record<string, unknown>,
    optInStatus: contact.optInStatus,
    lifetimeValue: contact.lifetimeValue?.toString() ?? '0',
    orderCount: contact.orderCount,
    lastOrderAt: contact.lastOrderAt?.toISOString() ?? null,
    lastMessageAt: contact.lastMessageAt?.toISOString() ?? null,
    createdAt: contact.createdAt.toISOString(),
    tags: contact.tags,
  };
}

export function buildEvaluationContext(
  execution: Pick<ExecutionSnapshot, 'id' | 'startedAt' | 'context' | 'triggerEvent'>,
  contact: ContactWithTags | null,
  now = new Date(),
): EvaluationContext {
  return {
    contact: contactToEvaluation(contact),
    event: execution.triggerEvent as EvaluationContext['event'],
    context: execution.context,
    execution: { id: execution.id, startedAt: execution.startedAt.toISOString() },
    now: now.toISOString(),
  };
}

@Injectable()
export class ContextBuilder {
  constructor(private readonly prisma: PrismaService) {}

  async loadContact(
    organizationId: string,
    contactId: string | null,
  ): Promise<ContactWithTags | null> {
    if (!contactId) {
      return null;
    }
    const contact = await this.prisma.contact.findFirst({
      where: { id: contactId, organizationId, deletedAt: null },
      include: { tagAssignments: { include: { tag: { select: { name: true } } } } },
    });
    if (!contact) {
      return null;
    }
    const { tagAssignments, ...rest } = contact;
    return { ...rest, tags: tagAssignments.map((assignment) => assignment.tag.name) };
  }

  async build(
    execution: ExecutionSnapshot,
  ): Promise<{ contact: ContactWithTags | null; evaluation: EvaluationContext }> {
    const contact = await this.loadContact(execution.organizationId, execution.contactId);
    return { contact, evaluation: buildEvaluationContext(execution, contact) };
  }
}
