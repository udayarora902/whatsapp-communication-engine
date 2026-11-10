import { Injectable, Logger } from '@nestjs/common';
import { Integration, IntegrationProvider } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { DomainEventPublisher } from '../../common/events/domain-event.publisher';
import { EVENTS } from '../../common/events/event-names';
import { AbandonedCartTracker, DEFAULT_ABANDONED_AFTER_MINUTES } from './abandoned-cart.tracker';
import {
  asString,
  ConnectorConfig,
  NormalizedIntegrationEvent,
} from './connectors/connector.interface';
import { ConnectorRegistry } from './connectors/connector.registry';
import { NotificationsService } from '../notifications/notifications.service';
import { IntegrationCommerceService } from './integration-commerce.service';
import { StoredWebhookPayload } from './integration-events.service';
import { IntegrationRetryableError, isRetryableFailure } from './integrations.errors';

export type ProcessingOutcome = 'PROCESSED' | 'SKIPPED' | 'ALREADY_PROCESSED';

@Injectable()
export class IntegrationEventProcessingService {
  private readonly logger = new Logger(IntegrationEventProcessingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: ConnectorRegistry,
    private readonly commerce: IntegrationCommerceService,
    private readonly events: DomainEventPublisher,
    private readonly carts: AbandonedCartTracker,
    private readonly notifications: NotificationsService,
  ) {}

  async processEvent(eventId: string): Promise<ProcessingOutcome> {
    const event = await this.prisma.integrationEvent.findUnique({
      where: { id: eventId },
      include: { integration: true },
    });
    if (!event || event.integration.deletedAt) {
      return 'SKIPPED';
    }
    // Claiming the row atomically keeps a duplicate job or a concurrent worker from applying the
    // same order twice.
    const claimed = await this.prisma.integrationEvent.updateMany({
      where: { id: event.id, status: 'RECEIVED' },
      data: { status: 'PROCESSING' },
    });
    if (claimed.count === 0) {
      return 'ALREADY_PROCESSED';
    }
    const connector = this.registry.get(event.integration.provider);
    const stored = event.payload as unknown as StoredWebhookPayload;
    const config = event.integration.config as ConnectorConfig;
    try {
      const normalized = connector.parseWebhook(stored.body, stored.headers ?? {}, config);
      let handled = 0;
      for (const item of normalized) {
        if (await this.handle(event.integration, item, config)) {
          handled += 1;
        }
      }
      const status = handled > 0 ? 'PROCESSED' : 'SKIPPED';
      await this.prisma.integrationEvent.update({
        where: { id: event.id },
        data: {
          status,
          processedAt: new Date(),
          error: handled > 0 ? null : 'No contact could be resolved for this event',
        },
      });
      return status;
    } catch (error) {
      const message = (error as Error).message ?? 'Unknown error';
      if (isRetryableFailure(error)) {
        await this.prisma.integrationEvent.update({
          where: { id: event.id },
          data: { status: 'RECEIVED', error: message.slice(0, 1000) },
        });
        throw error instanceof IntegrationRetryableError
          ? error
          : new IntegrationRetryableError(message);
      }
      await this.prisma.integrationEvent.update({
        where: { id: event.id },
        data: { status: 'FAILED', processedAt: new Date(), error: message.slice(0, 1000) },
      });
      return 'SKIPPED';
    }
  }

  // Returns true when the event produced a side effect. Checkout tracking counts even without a
  // resolvable contact so the row is not marked as skipped.
  private async handle(
    integration: Integration,
    item: NormalizedIntegrationEvent,
    config: ConnectorConfig,
  ): Promise<boolean> {
    if (integration.provider === IntegrationProvider.SHOPIFY && item.eventType === 'custom') {
      return this.handleShopifyCustom(integration, item, config);
    }
    if (
      item.eventType === 'order.created' &&
      integration.provider === IntegrationProvider.SHOPIFY
    ) {
      const checkoutToken = asString(item.raw.checkout_token);
      if (checkoutToken) {
        await this.carts.complete(integration.id, checkoutToken);
      }
    }
    const contact = await this.commerce.resolveContact(
      integration.organizationId,
      item.contact,
      integration.provider,
    );
    if (!contact) {
      return false;
    }
    const base = {
      contactId: contact.id,
      integrationId: integration.id,
      provider: integration.provider,
    };
    switch (item.eventType) {
      case 'order.created': {
        const order = item.order;
        if (order) {
          await this.commerce.applyOrder(
            integration.organizationId,
            contact.id,
            order.id,
            order.amount,
            item.occurredAt,
          );
          this.events.publish(EVENTS.ORDER_CREATED, integration.organizationId, {
            ...base,
            orderId: order.id,
            orderNumber: order.number,
            amount: order.amount,
            currency: order.currency,
            items: order.items ?? [],
          });
        }
        return true;
      }
      case 'order.delivered':
        this.events.publish(EVENTS.ORDER_DELIVERED, integration.organizationId, {
          ...base,
          orderId: item.order?.id,
          amount: item.order?.amount,
          currency: item.order?.currency,
        });
        return true;
      case 'payment.failed':
        this.events.publish(EVENTS.PAYMENT_FAILED, integration.organizationId, {
          ...base,
          paymentId: item.payment?.id,
          amount: item.payment?.amount,
          currency: item.payment?.currency,
          reason: item.payment?.reason,
        });
        return true;
      case 'payment.captured':
        this.events.publish('payment.captured', integration.organizationId, {
          ...base,
          paymentId: item.payment?.id,
          amount: item.payment?.amount,
          currency: item.payment?.currency,
        });
        return true;
      case 'cart.abandoned':
        this.events.publish(EVENTS.CART_ABANDONED, integration.organizationId, {
          ...base,
          checkoutId: item.order?.id,
          amount: item.order?.amount,
          currency: item.order?.currency,
          items: item.order?.items ?? [],
        });
        return true;
      case 'customer.created':
        // Resolving the contact already created it. The contacts domain emits contact.created.
        return true;
      default:
        this.events.publish('integration.custom_event', integration.organizationId, {
          ...base,
          raw: item.raw,
        });
        return true;
    }
  }

  // Admins get a personal notification (and email) because only they can reinstall the app.
  private async notifyAdminsOfUninstall(integration: Integration): Promise<void> {
    const admins = await this.prisma.organizationMember.findMany({
      where: {
        organizationId: integration.organizationId,
        status: 'ACTIVE',
        role: { key: { in: ['owner', 'admin'] } },
      },
      select: { userId: true },
      take: 50,
    });
    const shop = integration.externalAccountId ?? integration.name;
    for (const admin of admins) {
      await this.notifications.notify({
        organizationId: integration.organizationId,
        userId: admin.userId,
        type: 'integration.uninstalled',
        title: 'Shopify app uninstalled',
        body: `The WhatsApp Communication Engine app was uninstalled from ${shop}. Order and cart automations for this store are paused until it is reinstalled.`,
        data: { email: true, integrationId: integration.id, provider: integration.provider },
      });
    }
  }

  private async handleShopifyCustom(
    integration: Integration,
    item: NormalizedIntegrationEvent,
    config: ConnectorConfig,
  ): Promise<boolean> {
    const topic = asString(item.raw.topic);
    if (topic === 'app/uninstalled') {
      const result = await this.prisma.integration.updateMany({
        where: {
          id: integration.id,
          organizationId: integration.organizationId,
          status: { not: 'DISCONNECTED' },
        },
        data: { status: 'DISCONNECTED', credentialsCiphertext: null },
      });
      if (result.count > 0) {
        await this.notifyAdminsOfUninstall(integration);
      }
      return true;
    }
    if (topic !== 'checkouts/create' && topic !== 'checkouts/update') {
      return false;
    }
    const checkoutId = asString(item.raw.checkoutToken) ?? item.order?.id;
    if (!checkoutId) {
      return false;
    }
    if (item.order?.status === 'completed') {
      await this.carts.complete(integration.id, checkoutId);
      return true;
    }
    const minutes = Number(config.abandonedAfterMinutes) || DEFAULT_ABANDONED_AFTER_MINUTES;
    await this.carts.track(
      {
        integrationId: integration.id,
        organizationId: integration.organizationId,
        checkoutId,
        contact: item.contact,
        amount: item.order?.amount ?? 0,
        currency: item.order?.currency ?? 'USD',
        items: item.order?.items ?? [],
        createdAt: asString(item.raw.createdAt) ?? item.occurredAt.toISOString(),
        abandonedCheckoutUrl: asString(item.raw.abandonedCheckoutUrl),
      },
      minutes,
    );
    return true;
  }
}
