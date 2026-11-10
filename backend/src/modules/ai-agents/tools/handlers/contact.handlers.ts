import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../../infra/prisma/prisma.service';
import {
  ToolExecutionContext,
  ToolExecutionError,
  ToolHandler,
  configStringArray,
} from '../tool-handler.interface';

const MAX_ATTRIBUTE_VALUE_CHARS = 500;

function requireContact(context: ToolExecutionContext): string {
  if (!context.contactId) {
    throw new ToolExecutionError(
      'NO_CONVERSATION',
      'This tool needs an active conversation with a contact',
    );
  }
  return context.contactId;
}

// The contact profile exposed to the model leaves out identifiers that are not useful for a
// support reply and would otherwise flow into prompts and logs.
@Injectable()
export class GetContactHandler implements ToolHandler {
  readonly key = 'get_contact' as const;

  constructor(private readonly prisma: PrismaService) {}

  async execute(_input: Record<string, unknown>, context: ToolExecutionContext): Promise<unknown> {
    const contactId = requireContact(context);
    const contact = await this.prisma.contact.findFirst({
      where: { id: contactId, organizationId: context.organizationId, deletedAt: null },
      select: {
        firstName: true,
        lastName: true,
        fullName: true,
        locale: true,
        timezone: true,
        city: true,
        country: true,
        attributes: true,
        optInStatus: true,
        orderCount: true,
        lastOrderId: true,
        lastOrderAt: true,
        tagAssignments: { select: { tag: { select: { name: true } } } },
      },
    });
    if (!contact) {
      throw new ToolExecutionError('CONTACT_NOT_FOUND', 'Contact was not found');
    }
    return {
      name:
        contact.fullName ??
        ([contact.firstName, contact.lastName].filter(Boolean).join(' ') || null),
      locale: contact.locale,
      timezone: contact.timezone,
      city: contact.city,
      country: contact.country,
      optInStatus: contact.optInStatus,
      orderCount: contact.orderCount,
      lastOrderId: contact.lastOrderId,
      lastOrderAt: contact.lastOrderAt?.toISOString() ?? null,
      tags: contact.tagAssignments.map((t) => t.tag.name),
      attributes: contact.attributes,
    };
  }
}

@Injectable()
export class UpdateContactAttributeHandler implements ToolHandler {
  readonly key = 'update_contact_attribute' as const;

  constructor(private readonly prisma: PrismaService) {}

  async execute(input: Record<string, unknown>, context: ToolExecutionContext): Promise<unknown> {
    const contactId = requireContact(context);
    const key = String(input.key);
    const value = String(input.value).slice(0, MAX_ATTRIBUTE_VALUE_CHARS);
    const allowed = configStringArray(context.config, 'allowedKeys');
    if (!allowed.includes(key)) {
      throw new ToolExecutionError(
        'ATTRIBUTE_NOT_ALLOWED',
        `Attribute "${key}" is not in the allowlist`,
      );
    }
    const contact = await this.prisma.contact.findFirst({
      where: { id: contactId, organizationId: context.organizationId, deletedAt: null },
      select: { id: true, attributes: true },
    });
    if (!contact) {
      throw new ToolExecutionError('CONTACT_NOT_FOUND', 'Contact was not found');
    }
    const current =
      typeof contact.attributes === 'object' &&
      contact.attributes !== null &&
      !Array.isArray(contact.attributes)
        ? (contact.attributes as Record<string, unknown>)
        : {};
    await this.prisma.contact.update({
      where: { id: contact.id },
      data: { attributes: { ...current, [key]: value } as Prisma.InputJsonValue },
    });
    return { updated: true, key, value };
  }
}

@Injectable()
export class AddTagHandler implements ToolHandler {
  readonly key = 'add_tag' as const;

  constructor(private readonly prisma: PrismaService) {}

  async execute(input: Record<string, unknown>, context: ToolExecutionContext): Promise<unknown> {
    const contactId = requireContact(context);
    const tagName = String(input.tag).trim().slice(0, 60);
    if (tagName.length === 0) {
      throw new ToolExecutionError('INVALID_TAG', 'Tag name is empty');
    }
    const allowed = configStringArray(context.config, 'allowedTags');
    if (allowed.length > 0 && !allowed.includes(tagName)) {
      throw new ToolExecutionError('TAG_NOT_ALLOWED', `Tag "${tagName}" is not in the allowlist`);
    }
    const contact = await this.prisma.contact.findFirst({
      where: { id: contactId, organizationId: context.organizationId, deletedAt: null },
      select: { id: true },
    });
    if (!contact) {
      throw new ToolExecutionError('CONTACT_NOT_FOUND', 'Contact was not found');
    }
    const tag = await this.prisma.contactTag.upsert({
      where: { organizationId_name: { organizationId: context.organizationId, name: tagName } },
      create: { organizationId: context.organizationId, name: tagName },
      update: {},
    });
    await this.prisma.contactTagAssignment.upsert({
      where: { contactId_tagId: { contactId: contact.id, tagId: tag.id } },
      create: { contactId: contact.id, tagId: tag.id },
      update: {},
    });
    return { added: true, tag: tagName };
  }
}
