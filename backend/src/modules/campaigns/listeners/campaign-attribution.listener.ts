import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { DomainEvent, EVENTS } from '../../../common/events/event-names';
import { CampaignStatsService } from '../campaign-stats.service';

interface OrderCreatedPayload {
  contactId?: string;
  orderId?: string;
  amount?: number | string;
  currency?: string;
}

// Credits order revenue to the campaign that most recently reached the contact.
@Injectable()
export class CampaignAttributionListener {
  private readonly logger = new Logger(CampaignAttributionListener.name);

  constructor(private readonly stats: CampaignStatsService) {}

  @OnEvent(EVENTS.ORDER_CREATED, { async: true, promisify: true })
  async onOrderCreated(event: DomainEvent<OrderCreatedPayload>): Promise<void> {
    const { contactId, orderId } = event.payload;
    const amount = Number(event.payload.amount);
    if (!contactId || !orderId || !Number.isFinite(amount) || amount <= 0) {
      return;
    }
    try {
      const campaignId = await this.stats.attributeOrder(event.organizationId, {
        contactId,
        orderId,
        amount,
        currency: event.payload.currency,
        orderAt: orderTime(event.occurredAt),
      });
      if (campaignId) {
        this.logger.log(`Order ${orderId} attributed to campaign ${campaignId}`);
      }
    } catch (error) {
      this.logger.error(
        `Revenue attribution failed for order ${orderId}: ${(error as Error).message}`,
      );
    }
  }
}

function orderTime(raw: string): Date {
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}
