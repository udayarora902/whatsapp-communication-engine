import { Injectable, Logger } from '@nestjs/common';
import { InvoiceStatus, Subscription, SubscriptionStatus } from '@prisma/client';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { NotificationsService } from '../../notifications/notifications.service';
import { BillingService } from '../billing.service';
import { addInterval } from '../billing-periods';
import { InvoicesService } from '../invoices.service';
import { mergeBillingSettings, readBillingSettings } from '../org-settings';
import { PaymentWebhookEvent } from './payment-provider.interface';
import { WebhookReplayService } from './webhook-replay.service';

// Applies normalized provider events to subscriptions and invoices. Every handler is idempotent so a
// redelivered webhook never flips state twice.
@Injectable()
export class PaymentEventsService {
  private readonly logger = new Logger(PaymentEventsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
    private readonly invoices: InvoicesService,
    private readonly notifications: NotificationsService,
    private readonly replay: WebhookReplayService,
  ) {}

  async applyAll(events: PaymentWebhookEvent[]): Promise<{ applied: number; duplicates: number }> {
    let applied = 0;
    let duplicates = 0;
    for (const event of events) {
      const eventId = event.externalEventId;
      if (eventId && !(await this.replay.claim(event.provider, eventId, event.organizationId))) {
        this.logger.log(`Skipping duplicate ${event.provider} webhook event`);
        duplicates += 1;
        continue;
      }
      try {
        if (await this.apply(event)) {
          applied += 1;
        }
      } catch (error) {
        if (eventId) {
          await this.replay.release(event.provider, eventId);
        }
        throw error;
      }
    }
    return { applied, duplicates };
  }

  async apply(event: PaymentWebhookEvent): Promise<boolean> {
    const subscription = await this.resolveSubscription(event);
    if (!subscription) {
      this.logger.warn(`Ignoring ${event.provider} ${event.type}: no matching subscription`);
      return false;
    }
    switch (event.type) {
      case 'invoice.paid':
        await this.onInvoicePaid(subscription, event);
        break;
      case 'subscription.activated':
        await this.onActivated(subscription, event);
        break;
      case 'invoice.payment_failed':
        await this.onPaymentFailed(subscription, event);
        break;
      case 'subscription.cancelled':
        await this.onCancelled(subscription, event);
        break;
    }
    await this.billing.invalidate(subscription.organizationId);
    return true;
  }

  private async resolveSubscription(event: PaymentWebhookEvent): Promise<Subscription | null> {
    if (event.organizationId) {
      return this.prisma.subscription.findUnique({
        where: { organizationId: event.organizationId },
      });
    }
    if (event.externalSubscriptionId) {
      const bySub = await this.prisma.subscription.findFirst({
        where: {
          externalSubscriptionId: event.externalSubscriptionId,
          paymentProvider: event.provider,
        },
      });
      if (bySub) {
        return bySub;
      }
    }
    const invoice = await this.invoices.findByReference(undefined, {
      invoiceId: event.invoiceId,
      externalInvoiceId: event.externalInvoiceId,
    });
    return invoice
      ? this.prisma.subscription.findUnique({ where: { organizationId: invoice.organizationId } })
      : null;
  }

  private externalFields(event: PaymentWebhookEvent) {
    return {
      paymentProvider: event.provider,
      externalCustomerId: event.externalCustomerId ?? undefined,
      externalSubscriptionId: event.externalSubscriptionId ?? undefined,
    };
  }

  private async onInvoicePaid(sub: Subscription, event: PaymentWebhookEvent): Promise<void> {
    const invoice = await this.invoices.findByReference(sub.organizationId, {
      invoiceId: event.invoiceId,
      externalInvoiceId: event.externalInvoiceId,
    });
    if (invoice && invoice.status === InvoiceStatus.PAID) {
      return;
    }
    const now = event.occurredAt ?? new Date();
    if (invoice) {
      await this.invoices.markPaid(sub.organizationId, invoice.id, now, event.externalInvoiceId);
      const planItem = this.invoices
        .readLineItems(invoice)
        .find((li) => li.type === 'plan_fee' && li.planKey);
      const plan = planItem?.planKey ? await this.billing.requirePlan(planItem.planKey) : null;
      await this.prisma.subscription.update({
        where: { id: sub.id },
        data: {
          ...this.externalFields(event),
          status: SubscriptionStatus.ACTIVE,
          planId: plan?.id ?? sub.planId,
          billingInterval: planItem?.billingInterval ?? sub.billingInterval,
          currentPeriodStart: invoice.periodStart,
          currentPeriodEnd: invoice.periodEnd,
          trialEndsAt: null,
          cancelAtPeriodEnd: false,
          cancelledAt: null,
        },
      });
    } else {
      // A payment we cannot match to an invoice still proves the customer paid for a new period.
      const periodStart = sub.currentPeriodEnd > now ? sub.currentPeriodEnd : now;
      await this.prisma.subscription.update({
        where: { id: sub.id },
        data: {
          ...this.externalFields(event),
          status: SubscriptionStatus.ACTIVE,
          currentPeriodStart: periodStart,
          currentPeriodEnd: addInterval(periodStart, sub.billingInterval),
          trialEndsAt: null,
          cancelledAt: null,
        },
      });
    }
    await this.clearPastDue(sub);
    await this.notifications.notify({
      organizationId: sub.organizationId,
      type: 'billing.invoice_paid',
      title: invoice ? `Payment received for invoice ${invoice.number}` : 'Payment received',
      body: 'Thank you. Your subscription is active.',
      data: { invoiceId: invoice?.id, amountMinor: event.amountMinor, currency: event.currency },
    });
  }

  private async onActivated(sub: Subscription, event: PaymentWebhookEvent): Promise<void> {
    await this.prisma.subscription.update({
      where: { id: sub.id },
      data: {
        ...this.externalFields(event),
        status:
          sub.status === SubscriptionStatus.TRIALING
            ? SubscriptionStatus.TRIALING
            : SubscriptionStatus.ACTIVE,
        cancelledAt: null,
      },
    });
    if (sub.status !== SubscriptionStatus.PAST_DUE) {
      await this.clearPastDue(sub);
    }
  }

  private async onPaymentFailed(sub: Subscription, event: PaymentWebhookEvent): Promise<void> {
    if (sub.status === SubscriptionStatus.CANCELLED) {
      return;
    }
    await this.prisma.subscription.update({
      where: { id: sub.id },
      data: { ...this.externalFields(event), status: SubscriptionStatus.PAST_DUE },
    });
    // The grace period counts from the first failure of the dunning cycle, not the latest retry.
    const settings = await this.billing.getOrganizationSettings(sub.organizationId);
    if (sub.status !== SubscriptionStatus.PAST_DUE || !readBillingSettings(settings).pastDueSince) {
      await mergeBillingSettings(this.prisma, sub.organizationId, {
        pastDueSince: (event.occurredAt ?? new Date()).toISOString(),
      });
    }
    const invoice = await this.invoices.findByReference(sub.organizationId, {
      invoiceId: event.invoiceId,
      externalInvoiceId: event.externalInvoiceId,
    });
    await this.notifications.notify({
      organizationId: sub.organizationId,
      type: 'billing.payment_failed',
      title: 'Payment failed',
      body: 'We could not collect your subscription payment. Update your payment method to avoid interruption.',
      data: {
        email: true,
        invoiceId: invoice?.id,
        invoiceNumber: invoice?.number,
        amountMinor: event.amountMinor,
      },
    });
  }

  private async onCancelled(sub: Subscription, event: PaymentWebhookEvent): Promise<void> {
    if (sub.status === SubscriptionStatus.CANCELLED) {
      return;
    }
    await this.prisma.subscription.update({
      where: { id: sub.id },
      data: {
        ...this.externalFields(event),
        status: SubscriptionStatus.CANCELLED,
        cancelledAt: event.occurredAt ?? new Date(),
        cancelAtPeriodEnd: false,
      },
    });
    await this.notifications.notify({
      organizationId: sub.organizationId,
      type: 'billing.subscription_cancelled',
      title: 'Your subscription was cancelled',
      body: 'The payment provider reported the subscription as cancelled.',
      data: { email: true },
    });
  }

  private async clearPastDue(sub: Subscription): Promise<void> {
    await mergeBillingSettings(this.prisma, sub.organizationId, { pastDueSince: null });
  }
}
