import { Injectable, Logger } from '@nestjs/common';
import { Contact, IntegrationProvider, Prisma } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { DomainEventPublisher } from '../../common/events/domain-event.publisher';
import { EVENTS } from '../../common/events/event-names';
import { tryNormalizePhone } from '../../common/utils/phone';
import { ContactsService } from '../contacts/contacts.service';
import { TrackedCheckout } from './abandoned-cart.tracker';
import { NormalizedContact } from './connectors/connector.interface';

// Contact resolution and commerce side effects shared by the event processor and the abandoned
// cart cron. Every write is scoped by organizationId.
@Injectable()
export class IntegrationCommerceService {
  private readonly logger = new Logger(IntegrationCommerceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly contacts: ContactsService,
    private readonly events: DomainEventPublisher,
  ) {}

  // Used by the abandoned cart cron once a tracked checkout has aged past the threshold.
  async emitCartAbandoned(checkout: TrackedCheckout): Promise<boolean> {
    const integration = await this.prisma.integration.findFirst({
      where: {
        id: checkout.integrationId,
        organizationId: checkout.organizationId,
        deletedAt: null,
        status: 'CONNECTED',
      },
    });
    if (!integration) {
      return false;
    }
    const contact = await this.resolveContact(
      checkout.organizationId,
      checkout.contact,
      integration.provider,
    );
    if (!contact) {
      return false;
    }
    await this.prisma.integrationEvent.upsert({
      where: {
        integrationId_externalEventId: {
          integrationId: integration.id,
          externalEventId: `checkout:${checkout.checkoutId}:abandoned`,
        },
      },
      create: {
        integrationId: integration.id,
        externalEventId: `checkout:${checkout.checkoutId}:abandoned`,
        eventType: 'cart.abandoned',
        payload: checkout as unknown as Prisma.InputJsonObject,
        status: 'PROCESSED',
        processedAt: new Date(),
      },
      update: {},
    });
    this.events.publish(EVENTS.CART_ABANDONED, checkout.organizationId, {
      contactId: contact.id,
      integrationId: integration.id,
      provider: integration.provider,
      checkoutId: checkout.checkoutId,
      amount: checkout.amount,
      currency: checkout.currency,
      items: checkout.items,
      abandonedCheckoutUrl: checkout.abandonedCheckoutUrl,
    });
    return true;
  }

  async resolveContact(
    organizationId: string,
    contact: NormalizedContact,
    provider: IntegrationProvider,
  ): Promise<Contact | null> {
    const phone = contact.phone ? tryNormalizePhone(contact.phone) : null;
    if (phone) {
      return this.contacts.findOrCreateByPhone(organizationId, phone, {
        firstName: contact.firstName,
        lastName: contact.lastName,
        email: contact.email,
        source: provider.toLowerCase(),
      });
    }
    if (contact.email) {
      return this.prisma.contact.findFirst({
        where: { organizationId, email: contact.email.toLowerCase(), deletedAt: null },
      });
    }
    this.logger.debug(
      `Integration event without phone or email skipped for organization ${organizationId}`,
    );
    return null;
  }

  async applyOrder(
    organizationId: string,
    contactId: string,
    orderId: string,
    amount: number,
    at: Date,
  ): Promise<void> {
    await this.prisma.runInTransaction(async (tx) => {
      // A second delivery of the same order (another webhook id, a replay) must not count twice.
      await tx.contact.updateMany({
        where: {
          id: contactId,
          organizationId,
          OR: [{ lastOrderId: null }, { lastOrderId: { not: orderId } }],
        },
        data: {
          orderCount: { increment: 1 },
          lifetimeValue: { increment: Number.isFinite(amount) ? amount : 0 },
          lastOrderId: orderId,
          lastOrderAt: at,
        },
      });
    });
  }
}
