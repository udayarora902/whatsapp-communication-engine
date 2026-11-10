import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { BillingController } from './billing.controller';
import { BillingWebhooksController } from './billing-webhooks.controller';
import { BillingService } from './billing.service';
import { InvoicesService } from './invoices.service';
import { TaxDetailsService } from './invoicing/tax-details.service';
import { CheckoutService } from './payments/checkout.service';
import { MockPaymentProvider } from './payments/mock-payment.provider';
import { PaymentEventsService } from './payments/payment-events.service';
import { PaymentProviderRegistry } from './payments/payment-provider.registry';
import { RazorpayPaymentProvider } from './payments/razorpay-payment.provider';
import { StripePaymentProvider } from './payments/stripe-payment.provider';
import { WebhookReplayService } from './payments/webhook-replay.service';
import { SubscriptionLifecycleService } from './subscription-lifecycle.service';
import { SubscriptionsService } from './subscriptions.service';
import { UsageService } from './usage.service';
import { UsageThresholdsService } from './usage-thresholds.service';

@Module({
  imports: [NotificationsModule],
  controllers: [BillingController, BillingWebhooksController],
  providers: [
    BillingService,
    UsageService,
    UsageThresholdsService,
    InvoicesService,
    SubscriptionsService,
    SubscriptionLifecycleService,
    MockPaymentProvider,
    RazorpayPaymentProvider,
    StripePaymentProvider,
    PaymentProviderRegistry,
    PaymentEventsService,
    WebhookReplayService,
    CheckoutService,
    TaxDetailsService,
  ],
  exports: [
    BillingService,
    UsageService,
    InvoicesService,
    SubscriptionsService,
    SubscriptionLifecycleService,
  ],
})
export class BillingModule {}
