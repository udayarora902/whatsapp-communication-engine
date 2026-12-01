import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { DomainEvent, EVENTS } from '../../common/events/event-names';
import { WebhookDeliveriesService } from './webhook-deliveries.service';

// One handler per public event keeps internal events from leaking to tenants by accident. The
// list mirrors PUBLIC_WEBHOOK_EVENTS; the unit test asserts they stay in sync.
@Injectable()
export class WebhookDispatchListener {
  private readonly logger = new Logger(WebhookDispatchListener.name);

  constructor(private readonly deliveries: WebhookDeliveriesService) {}

  @OnEvent(EVENTS.CONTACT_CREATED, { async: true, promisify: true })
  @OnEvent(EVENTS.CONTACT_UPDATED, { async: true, promisify: true })
  @OnEvent(EVENTS.MESSAGE_RECEIVED, { async: true, promisify: true })
  @OnEvent(EVENTS.MESSAGE_SENT, { async: true, promisify: true })
  @OnEvent(EVENTS.MESSAGE_STATUS_UPDATED, { async: true, promisify: true })
  @OnEvent(EVENTS.MESSAGE_FAILED, { async: true, promisify: true })
  @OnEvent(EVENTS.CONVERSATION_CREATED, { async: true, promisify: true })
  @OnEvent(EVENTS.CONVERSATION_ASSIGNED, { async: true, promisify: true })
  @OnEvent(EVENTS.CONVERSATION_RESOLVED, { async: true, promisify: true })
  @OnEvent(EVENTS.CAMPAIGN_STARTED, { async: true, promisify: true })
  @OnEvent(EVENTS.CAMPAIGN_COMPLETED, { async: true, promisify: true })
  @OnEvent(EVENTS.WORKFLOW_EXECUTION_FINISHED, { async: true, promisify: true })
  @OnEvent(EVENTS.LINK_CLICKED, { async: true, promisify: true })
  @OnEvent(EVENTS.LINK_CONVERSION, { async: true, promisify: true })
  @OnEvent(EVENTS.CAMPAIGN_AB_WINNER_SELECTED, { async: true, promisify: true })
  @OnEvent(EVENTS.WHATSAPP_FLOW_COMPLETED, { async: true, promisify: true })
  @OnEvent(EVENTS.CONVERSATION_AD_REFERRAL, { async: true, promisify: true })
  @OnEvent(EVENTS.AD_CONVERSION, { async: true, promisify: true })
  async handle(event: DomainEvent): Promise<void> {
    if (!event?.organizationId || !event.name) {
      return;
    }
    try {
      await this.deliveries.dispatch(
        event.organizationId,
        String(event.name),
        event.occurredAt,
        event.payload ?? {},
      );
    } catch (error) {
      // A listener failure must never break the emitting request.
      this.logger.error(
        `Webhook dispatch for ${String(event.name)} failed: ${(error as Error).message}`,
      );
    }
  }
}

export const DISPATCHED_EVENTS = [
  EVENTS.CONTACT_CREATED,
  EVENTS.CONTACT_UPDATED,
  EVENTS.MESSAGE_RECEIVED,
  EVENTS.MESSAGE_SENT,
  EVENTS.MESSAGE_STATUS_UPDATED,
  EVENTS.MESSAGE_FAILED,
  EVENTS.CONVERSATION_CREATED,
  EVENTS.CONVERSATION_ASSIGNED,
  EVENTS.CONVERSATION_RESOLVED,
  EVENTS.CAMPAIGN_STARTED,
  EVENTS.CAMPAIGN_COMPLETED,
  EVENTS.WORKFLOW_EXECUTION_FINISHED,
  EVENTS.LINK_CLICKED,
  EVENTS.LINK_CONVERSION,
  EVENTS.CAMPAIGN_AB_WINNER_SELECTED,
  EVENTS.WHATSAPP_FLOW_COMPLETED,
  EVENTS.CONVERSATION_AD_REFERRAL,
  EVENTS.AD_CONVERSION,
];
