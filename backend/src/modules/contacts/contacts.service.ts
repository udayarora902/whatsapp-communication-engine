import { HttpStatus, Injectable } from '@nestjs/common';
import { Contact, OptInStatus, Prisma } from '@prisma/client';
import { DomainEventPublisher } from '../../common/events/domain-event.publisher';
import { EVENTS } from '../../common/events/event-names';
import { DomainError, NotFoundDomainError } from '../../common/errors/domain.errors';
import { CacheService } from '../../infra/redis/cache.service';
import { BillingService } from '../billing/billing.service';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { ContactAttributesService } from './contact-attributes.service';
import { normalizeContactPhone, toWaId } from './contact-phone';
import { CONTACT_LIST_INCLUDE, presentContact } from './contact-filters';
import { ContactDefaults, ContactLookupPort } from './contacts.contracts';
import { joinName, pickFields, UPDATABLE_FIELDS } from './contact-fields';
import { CreateContactDto, UpdateContactDto } from './dto/contacts.dto';
import { SuppressionService } from './suppression.service';
import { TagsService } from './tags.service';
import { buildTemplateContext } from './template-context';

@Injectable()
export class ContactsService implements ContactLookupPort {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
    private readonly events: DomainEventPublisher,
    private readonly attributes: ContactAttributesService,
    private readonly suppression: SuppressionService,
    private readonly tags: TagsService,
    private readonly billing: BillingService,
  ) {}

  // Soft deleted contacts do not count against the plan, matching what the contacts list shows.
  private async assertContactCapacity(organizationId: string): Promise<void> {
    await this.billing.assertLimitWithCount(organizationId, 'contacts', () =>
      this.prisma.contact.count({ where: { organizationId, deletedAt: null } }),
    );
  }

  async findOrCreateByPhone(
    organizationId: string,
    phoneE164: string,
    defaults: ContactDefaults = {},
  ): Promise<Contact> {
    const phone = normalizeContactPhone(phoneE164, await this.organizationCountry(organizationId));
    const existing = await this.prisma.contact.findUnique({
      where: { organizationId_phoneE164: { organizationId, phoneE164: phone } },
    });
    if (existing) {
      // A deleted contact who messages again is the same person, so the record is revived.
      return existing.deletedAt
        ? this.prisma.contact.update({ where: { id: existing.id }, data: { deletedAt: null } })
        : existing;
    }
    if (!defaults.bypassPlanLimit) {
      await this.assertContactCapacity(organizationId);
    }
    try {
      const created = await this.prisma.contact.create({
        data: {
          organizationId,
          phoneE164: phone,
          waId: defaults.waId ?? toWaId(phone),
          firstName: defaults.firstName,
          lastName: defaults.lastName,
          fullName: defaults.fullName ?? joinName(defaults.firstName, defaults.lastName),
          email: defaults.email,
          source: defaults.source ?? 'inbound',
          attributes: (defaults.attributes ?? {}) as Prisma.InputJsonValue,
          lastSeenAt: new Date(),
        },
      });
      this.events.publish(EVENTS.CONTACT_CREATED, organizationId, {
        contactId: created.id,
        phoneE164: created.phoneE164,
        source: created.source,
      });
      return created;
    } catch (error) {
      // Two inbound messages can race on the unique index; the loser reads the winner's row.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const winner = await this.prisma.contact.findUnique({
          where: { organizationId_phoneE164: { organizationId, phoneE164: phone } },
        });
        if (winner) {
          return winner;
        }
      }
      throw error;
    }
  }

  async getById(organizationId: string, contactId: string): Promise<Contact> {
    const contact = await this.prisma.contact.findFirst({
      where: { id: contactId, organizationId, deletedAt: null },
    });
    if (!contact) {
      throw new NotFoundDomainError('Contact', contactId);
    }
    return contact;
  }

  isSuppressed(organizationId: string, phoneE164: string): Promise<boolean> {
    return this.suppression.isSuppressed(organizationId, phoneE164);
  }

  buildTemplateContext(contact: Contact): Record<string, unknown> {
    return buildTemplateContext(contact);
  }

  async getDetail(organizationId: string, contactId: string) {
    const contact = await this.prisma.contact.findFirst({
      where: { id: contactId, organizationId },
      include: {
        ...CONTACT_LIST_INCLUDE,
        notes: { orderBy: { createdAt: 'desc' }, take: 5 },
        consents: { orderBy: { recordedAt: 'desc' }, take: 5 },
      },
    });
    if (!contact) {
      throw new NotFoundDomainError('Contact', contactId);
    }
    const { notes, consents, ...rest } = contact;
    return { ...presentContact(rest), recentNotes: notes, recentConsents: consents };
  }

  async create(organizationId: string, dto: CreateContactDto): Promise<Contact> {
    const phoneE164 = normalizeContactPhone(
      dto.phone,
      await this.organizationCountry(organizationId),
    );
    const duplicate = await this.prisma.contact.findFirst({
      where: {
        organizationId,
        OR: [{ phoneE164 }, ...(dto.externalId ? [{ externalId: dto.externalId }] : [])],
      },
      select: { id: true, phoneE164: true, externalId: true, deletedAt: true },
    });
    if (duplicate) {
      const field = duplicate.phoneE164 === phoneE164 ? 'phone' : 'externalId';
      throw new DomainError(
        'CONTACT_EXISTS',
        `A contact with this ${field} already exists`,
        HttpStatus.CONFLICT,
        {
          contactId: duplicate.id,
          field,
          deleted: duplicate.deletedAt !== null,
        },
      );
    }
    await this.assertContactCapacity(organizationId);
    const attributes = await this.attributes.validateAttributes(
      organizationId,
      dto.attributes ?? {},
      {
        enforceRequired: true,
      },
    );
    const now = new Date();
    const contact = await this.prisma.contact.create({
      data: {
        organizationId,
        phoneE164,
        waId: toWaId(phoneE164),
        ...pickFields(dto),
        fullName: dto.fullName ?? joinName(dto.firstName, dto.lastName),
        source: dto.source ?? 'manual',
        attributes: attributes as Prisma.InputJsonValue,
        optInStatus: dto.optInStatus ?? OptInStatus.UNKNOWN,
        optedInAt: dto.optInStatus === OptInStatus.OPTED_IN ? now : undefined,
        optedOutAt: dto.optInStatus === OptInStatus.OPTED_OUT ? now : undefined,
      },
    });
    if (dto.tagIds && dto.tagIds.length > 0) {
      await this.tags.assign(organizationId, contact.id, { tagIds: dto.tagIds });
    }
    this.events.publish(EVENTS.CONTACT_CREATED, organizationId, {
      contactId: contact.id,
      phoneE164: contact.phoneE164,
      source: contact.source,
    });
    return contact;
  }

  async update(organizationId: string, contactId: string, dto: UpdateContactDto): Promise<Contact> {
    const current = await this.getById(organizationId, contactId);
    const data: Prisma.ContactUncheckedUpdateInput = {};
    const changedFields: string[] = [];
    for (const field of UPDATABLE_FIELDS) {
      if (dto[field] !== undefined && dto[field] !== current[field]) {
        data[field] = dto[field];
        changedFields.push(field);
      }
    }
    if (dto.phone !== undefined) {
      const phoneE164 = normalizeContactPhone(
        dto.phone,
        await this.organizationCountry(organizationId),
      );
      if (phoneE164 !== current.phoneE164) {
        await this.assertUnique(organizationId, contactId, { phoneE164 });
        data.phoneE164 = phoneE164;
        data.waId = toWaId(phoneE164);
        changedFields.push('phoneE164');
      }
    }
    if (dto.externalId !== undefined && dto.externalId !== current.externalId) {
      await this.assertUnique(organizationId, contactId, { externalId: dto.externalId });
    }
    if (dto.attributes) {
      const merged = { ...(current.attributes as Record<string, unknown>), ...dto.attributes };
      data.attributes = (await this.attributes.validateAttributes(
        organizationId,
        merged,
      )) as Prisma.InputJsonValue;
      changedFields.push('attributes');
    }
    if (
      (data.firstName !== undefined || data.lastName !== undefined) &&
      dto.fullName === undefined
    ) {
      data.fullName = joinName(
        dto.firstName ?? current.firstName,
        dto.lastName ?? current.lastName,
      );
    }
    if (changedFields.length === 0) {
      return current;
    }
    const updated = await this.prisma.contact.update({ where: { id: current.id }, data });
    this.events.publish(EVENTS.CONTACT_UPDATED, organizationId, {
      contactId: current.id,
      changedFields,
    });
    return updated;
  }

  async softDelete(organizationId: string, contactId: string): Promise<void> {
    const contact = await this.getById(organizationId, contactId);
    await this.prisma.contact.update({
      where: { id: contact.id },
      data: { deletedAt: new Date() },
    });
  }

  async restore(organizationId: string, contactId: string): Promise<Contact> {
    // Erasure is irreversible, so an erased contact is not found here rather than brought back as
    // an anonymized placeholder in lists and segments.
    const contact = await this.prisma.contact.findFirst({
      where: { id: contactId, organizationId, erasedAt: null },
    });
    if (!contact) {
      throw new NotFoundDomainError('Contact', contactId);
    }
    if (contact.deletedAt) {
      await this.assertContactCapacity(organizationId);
    }
    return this.prisma.contact.update({ where: { id: contact.id }, data: { deletedAt: null } });
  }

  // Phone defaults depend on the organization country and that rarely changes, so it is cached.
  organizationCountry(organizationId: string): Promise<string> {
    return this.cache.remember(`org-country:${organizationId}`, 300, async () => {
      const org = await this.prisma.organization.findUnique({
        where: { id: organizationId },
        select: { country: true },
      });
      return org?.country ?? 'IN';
    });
  }

  private async assertUnique(
    organizationId: string,
    contactId: string,
    field: { phoneE164?: string; externalId?: string | null },
  ): Promise<void> {
    if (field.externalId === null || field.externalId === undefined) {
      if (field.phoneE164 === undefined) return;
    }
    const clash = await this.prisma.contact.findFirst({
      where: { organizationId, NOT: { id: contactId }, ...field },
      select: { id: true },
    });
    if (clash) {
      const name = field.phoneE164 ? 'phone' : 'externalId';
      throw new DomainError(
        'CONTACT_EXISTS',
        `A contact with this ${name} already exists`,
        HttpStatus.CONFLICT,
        {
          contactId: clash.id,
          field: name,
        },
      );
    }
  }
}
