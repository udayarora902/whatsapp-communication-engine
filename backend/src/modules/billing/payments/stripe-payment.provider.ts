import { Injectable } from '@nestjs/common';
import { BillingInterval } from '@prisma/client';
import { HttpClientService } from '../../../infra/http/http-client.service';
import { ProviderDomainError } from '../../../common/errors/domain.errors';
import { stripeEnv } from '../billing-env';
import { InvalidWebhookSignatureError, PaymentProviderUnavailableError } from '../billing.errors';
import {
  CheckoutContext,
  CheckoutOrganization,
  CheckoutPlan,
  CheckoutSession,
  PaymentEventType,
  PaymentProvider,
  PaymentWebhookEvent,
} from './payment-provider.interface';
import {
  asNumber,
  asRecord,
  asString,
  parseJsonBody,
  verifyStripeSignature,
} from './webhook-signatures';

const STRIPE_API = 'https://api.stripe.com/v1';

const EVENT_MAP: Record<string, PaymentEventType> = {
  'checkout.session.completed': 'invoice.paid',
  'customer.subscription.created': 'subscription.activated',
  'customer.subscription.updated': 'subscription.activated',
  'invoice.paid': 'invoice.paid',
  'invoice.payment_succeeded': 'invoice.paid',
  'invoice.payment_failed': 'invoice.payment_failed',
  'customer.subscription.deleted': 'subscription.cancelled',
};

interface StripeCheckoutSessionResponse {
  id?: string;
  url?: string;
}

// Stripe Checkout in payment mode. Stripe expects form encoded bodies, so the request is built with
// URLSearchParams and sent with an explicit content type.
@Injectable()
export class StripePaymentProvider implements PaymentProvider {
  readonly name = 'stripe' as const;

  constructor(private readonly http: HttpClientService) {}

  isEnabled(): boolean {
    return stripeEnv() !== null;
  }

  async createCheckoutSession(
    organization: CheckoutOrganization,
    plan: CheckoutPlan,
    interval: BillingInterval,
    context: CheckoutContext,
  ): Promise<CheckoutSession> {
    const env = stripeEnv();
    if (!env) {
      throw new PaymentProviderUnavailableError(this.name);
    }
    const form = new URLSearchParams();
    form.set('mode', 'payment');
    form.set('success_url', context.successUrl);
    form.set('cancel_url', context.cancelUrl);
    form.set('client_reference_id', context.invoiceId);
    form.set('line_items[0][quantity]', '1');
    form.set('line_items[0][price_data][currency]', plan.currency.toLowerCase());
    form.set('line_items[0][price_data][unit_amount]', String(context.amountMinor));
    form.set(
      'line_items[0][price_data][product_data][name]',
      `${plan.name} plan (${interval.toLowerCase()})`,
    );
    form.set('metadata[organizationId]', organization.id);
    form.set('metadata[invoiceId]', context.invoiceId);
    form.set('metadata[planKey]', plan.key);
    form.set('metadata[interval]', interval);
    form.set('payment_intent_data[metadata][organizationId]', organization.id);
    form.set('payment_intent_data[metadata][invoiceId]', context.invoiceId);
    const response = await this.http.requestJson<StripeCheckoutSessionResponse>(
      `${STRIPE_API}/checkout/sessions`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${env.secretKey}`,
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
        timeoutMs: 10000,
      },
    );
    if (response.status >= 300 || !response.body?.url || !response.body.id) {
      throw new ProviderDomainError('Stripe could not create a checkout session', {
        status: response.status,
      });
    }
    return { url: response.body.url, externalId: response.body.id };
  }

  parseWebhook(rawBody: Buffer, headers: Record<string, string>): PaymentWebhookEvent[] {
    const env = stripeEnv();
    if (!env) {
      throw new PaymentProviderUnavailableError(this.name);
    }
    if (!verifyStripeSignature(rawBody, headers['stripe-signature'], env.webhookSecret)) {
      throw new InvalidWebhookSignatureError(this.name);
    }
    const body = parseJsonBody(rawBody);
    const type = EVENT_MAP[asString(body.type) ?? ''];
    if (!type) {
      return [];
    }
    const object = asRecord(asRecord(body.data).object);
    const metadata = asRecord(object.metadata);
    const created = asNumber(body.created);
    const isSubscription = asString(object.object) === 'subscription';
    return [
      {
        type,
        provider: this.name,
        externalEventId: asString(body.id),
        organizationId: asString(metadata.organizationId),
        invoiceId: asString(metadata.invoiceId) ?? asString(object.client_reference_id),
        externalInvoiceId: isSubscription ? undefined : asString(object.id),
        externalCustomerId: asString(object.customer),
        externalSubscriptionId: isSubscription
          ? asString(object.id)
          : asString(object.subscription),
        amountMinor:
          asNumber(object.amount_total) ??
          asNumber(object.amount_paid) ??
          asNumber(object.amount_due),
        currency: asString(object.currency)?.toUpperCase(),
        occurredAt: created ? new Date(created * 1000) : new Date(),
      },
    ];
  }
}
