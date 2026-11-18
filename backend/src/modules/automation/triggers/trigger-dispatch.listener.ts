import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { DomainEvent, EVENTS } from '../../../common/events/event-names';
import { COMMERCE_EVENTS } from '../../integrations/commerce-events';
import { OrderCancellationService } from './order-cancellation.service';
import { TriggerDispatchService } from './trigger-dispatch.service';

// Thin listener: every supported event fans out to the dispatcher which only writes rows and
// enqueues jobs. Errors are logged so a failing workflow never breaks the emitting request.
@Injectable()
export class TriggerDispatchListener {
  private readonly logger = new Logger(TriggerDispatchListener.name);

  constructor(
    private readonly dispatch: TriggerDispatchService,
    private readonly cancellations: OrderCancellationService,
  ) {}

  @OnEvent(EVENTS.CONTACT_CREATED)
  onContactCreated(event: DomainEvent): Promise<void> {
    return this.handle(event);
  }

  @OnEvent(EVENTS.CONTACT_UPDATED)
  onContactUpdated(event: DomainEvent): Promise<void> {
    return this.handle(event);
  }

  @OnEvent(EVENTS.CONTACT_TAG_ADDED)
  onContactTagAdded(event: DomainEvent): Promise<void> {
    return this.handle(event);
  }

  @OnEvent(EVENTS.MESSAGE_RECEIVED)
  async onMessageReceived(event: DomainEvent): Promise<void> {
    await this.resume(event);
    await this.handle(event);
  }

  // A new order resumes flows waiting for it (abandoned cart recovery stops on purchase).
  @OnEvent(EVENTS.ORDER_CREATED)
  async onOrderCreated(event: DomainEvent): Promise<void> {
    await this.resume(event);
    await this.handle(event);
  }

  @OnEvent(COMMERCE_EVENTS.ORDER_PREPAID_CONVERTED)
  async onPrepaidConverted(event: DomainEvent): Promise<void> {
    await this.resume(event);
    await this.handle(event);
  }

  @OnEvent(COMMERCE_EVENTS.ORDER_CANCELLED)
  async onOrderCancelled(event: DomainEvent): Promise<void> {
    const orderId = event?.payload?.orderId;
    if (event?.organizationId && typeof orderId === 'string') {
      try {
        await this.cancellations.cancelForOrder(event.organizationId, orderId);
      } catch (error) {
        this.logger.error(
          `Failed to stop flows for a cancelled order: ${(error as Error).message}`,
        );
      }
    }
    await this.handle(event);
  }

  @OnEvent(COMMERCE_EVENTS.ORDER_SHIPPED)
  onOrderShipped(event: DomainEvent): Promise<void> {
    return this.handle(event);
  }

  @OnEvent(COMMERCE_EVENTS.ORDER_OUT_FOR_DELIVERY)
  onOutForDelivery(event: DomainEvent): Promise<void> {
    return this.handle(event);
  }

  @OnEvent(EVENTS.ORDER_DELIVERED)
  onOrderDelivered(event: DomainEvent): Promise<void> {
    return this.handle(event);
  }

  @OnEvent(COMMERCE_EVENTS.REFUND_CREATED)
  onRefundCreated(event: DomainEvent): Promise<void> {
    return this.handle(event);
  }

  @OnEvent(EVENTS.PAYMENT_FAILED)
  onPaymentFailed(event: DomainEvent): Promise<void> {
    return this.handle(event);
  }

  @OnEvent(EVENTS.CART_ABANDONED)
  onCartAbandoned(event: DomainEvent): Promise<void> {
    return this.handle(event);
  }

  private async resume(event: DomainEvent): Promise<void> {
    if (!event?.organizationId) {
      return;
    }
    try {
      await this.dispatch.resumeWaiting(event);
    } catch (error) {
      this.logger.error(`Failed to resume waiting executions: ${(error as Error).message}`);
    }
  }

  private async handle(event: DomainEvent): Promise<void> {
    if (!event?.organizationId) {
      return;
    }
    try {
      await this.dispatch.dispatch(event);
    } catch (error) {
      this.logger.error(`Trigger dispatch failed for ${event.name}: ${(error as Error).message}`);
    }
  }
}
