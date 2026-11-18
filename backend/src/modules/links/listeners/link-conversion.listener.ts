import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { DomainEvent, EVENTS } from '../../../common/events/event-names';
import { LinkAttributionService } from '../services/link-attribution.service';

interface OrderCreatedPayload {
  contactId?: string;
  orderId?: string;
  amount?: number | string;
  currency?: string;
  integrationId?: string;
}

// Click based attribution runs beside the reply based listener in campaigns. It writes recipient
// level conversion and revenue, which analytics prefers over the campaign level reply estimate.
@Injectable()
export class LinkConversionListener {
  private readonly logger = new Logger(LinkConversionListener.name);

  constructor(private readonly attribution: LinkAttributionService) {}

  @OnEvent(EVENTS.ORDER_CREATED, { async: true, promisify: true })
  async onOrderCreated(event: DomainEvent<OrderCreatedPayload>): Promise<void> {
    const { contactId, orderId } = event.payload;
    if (!contactId || !orderId) {
      return;
    }
    const occurred = new Date(event.occurredAt);
    try {
      const campaignId = await this.attribution.attributeOrder(event.organizationId, {
        contactId,
        orderId,
        amount: event.payload.amount,
        currency: event.payload.currency ?? null,
        orderAt: Number.isNaN(occurred.getTime()) ? new Date() : occurred,
      });
      if (campaignId) {
        this.logger.log(`Order ${orderId} attributed by click to campaign ${campaignId}`);
      }
    } catch (error) {
      this.logger.error(
        `Click attribution failed for order ${orderId}: ${(error as Error).message}`,
      );
    }
  }
}
