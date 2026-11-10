import { Injectable } from '@nestjs/common';
import { BillingInterval } from '@prisma/client';
import { HttpClientService } from '../../../infra/http/http-client.service';
import { ProviderDomainError } from '../../../common/errors/domain.errors';
import { razorpayEnv } from '../billing-env';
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
  verifyRazorpaySignature,
} from './webhook-signatures';

const RAZORPAY_API = 'https://api.razorpay.com/v1';

const EVENT_MAP: Record<string, PaymentEventType> = {
  'subscription.activated': 'subscription.activated',
  'subscription.charged': 'invoice.paid',
  'invoice.paid': 'invoice.paid',
  'payment_link.paid': 'invoice.paid',
  'payment.captured': 'invoice.paid',
  'payment.failed': 'invoice.payment_failed',
  'subscription.cancelled': 'subscription.cancelled',
  'subscription.completed': 'subscription.cancelled',
};

interface RazorpayPaymentLinkResponse {
  id?: string;
  short_url?: string;
}

// Razorpay Payment Links are used for one-off plan fees. The organization and invoice ids travel in
// the notes object so the webhook can be matched back without storing provider state.
@Injectable()
export class RazorpayPaymentProvider implements PaymentProvider {
  readonly name = 'razorpay' as const;

  constructor(private readonly http: HttpClientService) {}

  isEnabled(): boolean {
    return razorpayEnv() !== null;
  }

  async createCheckoutSession(
    organization: CheckoutOrganization,
    plan: CheckoutPlan,
    interval: BillingInterval,
    context: CheckoutContext,
  ): Promise<CheckoutSession> {
    const env = razorpayEnv();
    if (!env) {
      throw new PaymentProviderUnavailableError(this.name);
    }
    const basic = Buffer.from(`${env.keyId}:${env.keySecret}`).toString('base64');
    const response = await this.http.requestJson<RazorpayPaymentLinkResponse>(
      `${RAZORPAY_API}/payment_links`,
      {
        method: 'POST',
        headers: { authorization: `Basic ${basic}` },
        body: {
          amount: context.amountMinor,
          currency: plan.currency,
          description: `${plan.name} plan (${interval.toLowerCase()}) for ${organization.name}`,
          reference_id: context.invoiceId,
          callback_url: context.successUrl,
          callback_method: 'get',
          notes: {
            organizationId: organization.id,
            invoiceId: context.invoiceId,
            planKey: plan.key,
            interval,
          },
        },
        timeoutMs: 10000,
      },
    );
    if (response.status >= 300 || !response.body?.short_url || !response.body.id) {
      throw new ProviderDomainError('Razorpay could not create a payment link', {
        status: response.status,
      });
    }
    return { url: response.body.short_url, externalId: response.body.id };
  }

  parseWebhook(rawBody: Buffer, headers: Record<string, string>): PaymentWebhookEvent[] {
    const env = razorpayEnv();
    if (!env) {
      throw new PaymentProviderUnavailableError(this.name);
    }
    if (!verifyRazorpaySignature(rawBody, headers['x-razorpay-signature'], env.webhookSecret)) {
      throw new InvalidWebhookSignatureError(this.name);
    }
    const body = parseJsonBody(rawBody);
    const eventName = asString(body.event) ?? '';
    const type = EVENT_MAP[eventName];
    if (!type) {
      return [];
    }
    const payload = asRecord(body.payload);
    const payment = asRecord(asRecord(payload.payment).entity);
    const link = asRecord(asRecord(payload.payment_link).entity);
    const subscription = asRecord(asRecord(payload.subscription).entity);
    const invoice = asRecord(asRecord(payload.invoice).entity);
    const notes = {
      ...asRecord(subscription.notes),
      ...asRecord(invoice.notes),
      ...asRecord(link.notes),
      ...asRecord(payment.notes),
    };
    const createdAt = asNumber(body.created_at);
    return [
      {
        type,
        provider: this.name,
        // Razorpay sends a unique id per delivery attempt group in x-razorpay-event-id. Older
        // payloads without it fall back to event name plus entity id, which is stable on replay.
        externalEventId:
          headers['x-razorpay-event-id'] ??
          `${eventName}:${asString(payment.id) ?? asString(invoice.id) ?? asString(link.id) ?? asString(subscription.id) ?? ''}`,
        organizationId: asString(notes.organizationId),
        invoiceId: asString(notes.invoiceId) ?? asString(link.reference_id),
        externalInvoiceId: asString(link.id) ?? asString(invoice.id) ?? asString(payment.id),
        externalCustomerId: asString(subscription.customer_id) ?? asString(payment.customer_id),
        externalSubscriptionId: asString(subscription.id),
        amountMinor:
          asNumber(payment.amount) ?? asNumber(link.amount_paid) ?? asNumber(invoice.amount_paid),
        currency:
          asString(payment.currency) ?? asString(link.currency) ?? asString(invoice.currency),
        occurredAt: createdAt ? new Date(createdAt * 1000) : new Date(),
      },
    ];
  }
}
