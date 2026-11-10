import { Injectable } from '@nestjs/common';
import { BillingInterval } from '@prisma/client';
import { isMockPaymentsEnabled } from '../billing-env';
import { InvalidWebhookSignatureError } from '../billing.errors';
import {
  CheckoutContext,
  CheckoutOrganization,
  CheckoutPlan,
  CheckoutSession,
  PaymentEventType,
  PaymentProvider,
  PaymentWebhookEvent,
} from './payment-provider.interface';
import { asNumber, asRecord, asString, parseJsonBody } from './webhook-signatures';

export const MOCK_WEBHOOK_HEADER = 'x-mock-signature';
export const MOCK_WEBHOOK_SECRET = 'mock';

const EVENT_TYPES: PaymentEventType[] = [
  'subscription.activated',
  'invoice.paid',
  'invoice.payment_failed',
  'subscription.cancelled',
];

// Used in development and tests. Webhooks carry the normalized event directly:
// { type, data: { organizationId?, invoiceId?, externalId? } } signed with the literal header value "mock".
@Injectable()
export class MockPaymentProvider implements PaymentProvider {
  readonly name = 'mock' as const;

  isEnabled(): boolean {
    return isMockPaymentsEnabled();
  }

  async createCheckoutSession(
    organization: CheckoutOrganization,
    plan: CheckoutPlan,
    interval: BillingInterval,
    context: CheckoutContext,
  ): Promise<CheckoutSession> {
    const externalId = `mock_${context.invoiceId}`;
    const url = `https://checkout.mock.local/pay/${externalId}?plan=${plan.key}&interval=${interval}&org=${organization.id}`;
    return { url, externalId };
  }

  parseWebhook(rawBody: Buffer, headers: Record<string, string>): PaymentWebhookEvent[] {
    if (headers[MOCK_WEBHOOK_HEADER] !== MOCK_WEBHOOK_SECRET) {
      throw new InvalidWebhookSignatureError(this.name);
    }
    const body = parseJsonBody(rawBody);
    const type = asString(body.type);
    if (!type || !EVENT_TYPES.includes(type as PaymentEventType)) {
      return [];
    }
    const data = asRecord(body.data);
    return [
      {
        type: type as PaymentEventType,
        provider: this.name,
        externalEventId: asString(body.id),
        organizationId: asString(data.organizationId),
        invoiceId: asString(data.invoiceId),
        externalInvoiceId: asString(data.externalId),
        externalCustomerId: asString(data.customerId),
        externalSubscriptionId: asString(data.subscriptionId),
        amountMinor: asNumber(data.amountMinor),
        currency: asString(data.currency),
        occurredAt: new Date(),
      },
    ];
  }
}
