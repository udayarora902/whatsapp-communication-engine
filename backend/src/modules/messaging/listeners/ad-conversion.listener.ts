import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { DomainEvent, EVENTS } from '../../../common/events/event-names';
import { AdAttributionService } from '../ad-attribution.service';

interface OrderCreatedPayload {
  contactId?: string;
  orderId?: string;
  amount?: number | string;
  currency?: string;
}

// Ad attribution runs beside campaign click attribution. A failure here must never block the
// other listeners of the same order event, so errors are logged and swallowed.
@Injectable()
export class AdConversionListener {
  private readonly logger = new Logger(AdConversionListener.name);

  constructor(private readonly attribution: AdAttributionService) {}

  @OnEvent(EVENTS.ORDER_CREATED, { async: true, promisify: true })
  async onOrderCreated(event: DomainEvent<OrderCreatedPayload>): Promise<void> {
    const { contactId, orderId } = event.payload ?? {};
    if (typeof contactId !== 'string' || typeof orderId !== 'string' || !UUID.test(contactId)) {
      return;
    }
    const occurred = new Date(event.occurredAt);
    try {
      const sourceId = await this.attribution.attributeOrder(event.organizationId, {
        contactId,
        orderId,
        amount: event.payload.amount,
        currency: event.payload.currency ?? null,
        orderAt: Number.isNaN(occurred.getTime()) ? new Date() : occurred,
      });
      if (sourceId) {
        this.logger.log(`Order ${orderId} attributed to ad source ${sourceId}`);
      }
    } catch (error) {
      this.logger.error(`Ad attribution failed for order ${orderId}: ${(error as Error).message}`);
    }
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
