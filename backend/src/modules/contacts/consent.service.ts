import { Injectable } from '@nestjs/common';
import { ChannelType, Contact, OptInStatus, Prisma } from '@prisma/client';
import { DomainEventPublisher } from '../../common/events/domain-event.publisher';
import { EVENTS } from '../../common/events/event-names';
import { NotFoundDomainError } from '../../common/errors/domain.errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { SuppressionService } from './suppression.service';

export interface ConsentChangeInput {
  source: string;
  evidence?: Record<string, unknown>;
  channel?: ChannelType;
}

@Injectable()
export class ConsentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly suppression: SuppressionService,
    private readonly events: DomainEventPublisher,
  ) {}

  async optIn(
    organizationId: string,
    contactId: string,
    input: ConsentChangeInput,
  ): Promise<Contact> {
    const contact = await this.requireContact(organizationId, contactId);
    const now = new Date();
    const updated = await this.prisma.runInTransaction(async (tx) => {
      await tx.consentRecord.create({
        data: {
          contactId: contact.id,
          channel: input.channel ?? ChannelType.WHATSAPP,
          status: OptInStatus.OPTED_IN,
          source: input.source,
          evidence: (input.evidence ?? undefined) as Prisma.InputJsonValue | undefined,
          recordedAt: now,
        },
      });
      await this.suppression.removeByPhone(organizationId, contact.phoneE164, tx);
      return tx.contact.update({
        where: { id: contact.id },
        data: { optInStatus: OptInStatus.OPTED_IN, optedInAt: now },
      });
    });
    this.events.publish(EVENTS.CONTACT_UPDATED, organizationId, {
      contactId: contact.id,
      changedFields: ['optInStatus', 'optedInAt'],
    });
    return updated;
  }

  async optOut(
    organizationId: string,
    contactId: string,
    input: ConsentChangeInput,
  ): Promise<Contact> {
    const contact = await this.requireContact(organizationId, contactId);
    const now = new Date();
    const updated = await this.prisma.runInTransaction(async (tx) => {
      await tx.consentRecord.create({
        data: {
          contactId: contact.id,
          channel: input.channel ?? ChannelType.WHATSAPP,
          status: OptInStatus.OPTED_OUT,
          source: input.source,
          evidence: (input.evidence ?? undefined) as Prisma.InputJsonValue | undefined,
          recordedAt: now,
        },
      });
      await this.suppression.add(
        organizationId,
        contact.phoneE164,
        `opt_out:${input.source}`,
        undefined,
        tx,
      );
      return tx.contact.update({
        where: { id: contact.id },
        data: { optInStatus: OptInStatus.OPTED_OUT, optedOutAt: now },
      });
    });
    this.events.publish(EVENTS.CONTACT_OPTED_OUT, organizationId, {
      contactId: contact.id,
      phoneE164: contact.phoneE164,
      source: input.source,
    });
    return updated;
  }

  listConsents(organizationId: string, contactId: string, limit = 50) {
    return this.prisma.consentRecord.findMany({
      where: { contactId, contact: { organizationId } },
      orderBy: { recordedAt: 'desc' },
      take: Math.min(limit, 200),
    });
  }

  private async requireContact(organizationId: string, contactId: string): Promise<Contact> {
    const contact = await this.prisma.contact.findFirst({
      where: { id: contactId, organizationId, deletedAt: null },
    });
    if (!contact) {
      throw new NotFoundDomainError('Contact', contactId);
    }
    return contact;
  }
}
