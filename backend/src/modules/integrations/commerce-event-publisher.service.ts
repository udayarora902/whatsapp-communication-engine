import { Injectable, Logger } from '@nestjs/common';
import { Contact, Integration, IntegrationProvider } from '@prisma/client';
import { DomainEventPublisher } from '../../common/events/domain-event.publisher';
import { EVENTS } from '../../common/events/event-names';
import { asString, NormalizedIntegrationEvent } from './connectors/connector.interface';
import { shopifyContact } from './connectors/shopify/shopify.parser';
import { CommerceActionsService } from './commerce-actions.service';
import { CommerceEventBase, orderEventPayload } from './commerce-event-payload';
import { COMMERCE_EVENTS, PREPAID_CONVERTED_TAG } from './commerce-events';
import { IntegrationCommerceService } from './integration-commerce.service';
import { IntegrationRetryableError } from './integrations.errors';

const ORDER_EVENT_NAMES: Partial<Record<NormalizedIntegrationEvent['eventType'], string>> = {
  'order.cancelled': COMMERCE_EVENTS.ORDER_CANCELLED,
  'order.shipped': COMMERCE_EVENTS.ORDER_SHIPPED,
  'order.out_for_delivery': COMMERCE_EVENTS.ORDER_OUT_FOR_DELIVERY,
  'order.delivered': COMMERCE_EVENTS.ORDER_DELIVERED,
  'refund.created': COMMERCE_EVENTS.REFUND_CREATED,
};

// Turns normalized provider events into domain events with full commerce payloads. Kept apart
// from the processing service, which owns claiming rows and error bookkeeping.
@Injectable()
export class CommerceEventPublisher {
  private readonly logger = new Logger(CommerceEventPublisher.name);

  constructor(
    private readonly events: DomainEventPublisher,
    private readonly commerce: IntegrationCommerceService,
    private readonly actions: CommerceActionsService,
  ) {}

  // Fulfillment, fulfillment event and refund payloads carry no customer, so for Shopify the
  // contact comes from the order itself, fetched through the Admin API.
  async resolveContact(
    integration: Integration,
    item: NormalizedIntegrationEvent,
  ): Promise<Contact | null> {
    const direct = await this.commerce.resolveContact(
      integration.organizationId,
      item.contact,
      integration.provider,
    );
    if (direct || integration.provider !== IntegrationProvider.SHOPIFY || !item.order?.id) {
      return direct;
    }
    if (!(item.eventType in ORDER_EVENT_NAMES)) {
      return null;
    }
    const order = await this.actions.getShopifyOrder(
      integration.organizationId,
      integration.id,
      item.order.id,
    );
    if (!order) {
      return null;
    }
    return this.commerce.resolveContact(
      integration.organizationId,
      shopifyContact(order),
      integration.provider,
    );
  }

  async publish(
    integration: Integration,
    item: NormalizedIntegrationEvent,
    contactId: string,
  ): Promise<boolean> {
    const organizationId = integration.organizationId;
    const base: CommerceEventBase = {
      contactId,
      integrationId: integration.id,
      provider: integration.provider,
    };
    const order = item.order;
    if (item.eventType === 'order.created' && order) {
      await this.commerce.applyOrder(
        organizationId,
        contactId,
        order.id,
        order.amount,
        item.occurredAt,
      );
      this.events.publish(EVENTS.ORDER_CREATED, organizationId, orderEventPayload(base, order));
      return true;
    }
    const eventName = ORDER_EVENT_NAMES[item.eventType];
    if (eventName && order) {
      this.events.publish(eventName, organizationId, orderEventPayload(base, order));
      return true;
    }
    if (item.eventType === 'payment_link.paid' && order) {
      await this.tagPrepaidOrder(organizationId, asString(item.raw.shopifyIntegrationId), order.id);
      this.events.publish(COMMERCE_EVENTS.ORDER_PREPAID_CONVERTED, organizationId, {
        ...base,
        orderId: order.id,
        amount: order.amount,
        currency: order.currency,
        paymentId: item.payment?.id ?? null,
        paymentLinkId: asString(item.raw.paymentLinkId) ?? null,
      });
      return true;
    }
    return false;
  }

  // Best effort: the conversion event is still published when the order cannot be tagged
  // (no Shopify store, order from another channel). Transient failures retry the whole event,
  // which is safe because nothing has been published yet.
  private async tagPrepaidOrder(
    organizationId: string,
    shopifyIntegrationId: string | undefined,
    orderId: string,
  ): Promise<void> {
    try {
      await this.actions.addOrderTags(organizationId, shopifyIntegrationId ?? null, orderId, [
        PREPAID_CONVERTED_TAG,
      ]);
    } catch (error) {
      if (error instanceof IntegrationRetryableError) {
        throw error;
      }
      this.logger.warn(
        `Prepaid conversion for order ${orderId} was not tagged: ${(error as Error).message}`,
      );
    }
  }
}
