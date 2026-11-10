import { BillingInterval } from '@prisma/client';

export type PaymentProviderName = 'mock' | 'razorpay' | 'stripe';

export type PaymentEventType =
  'subscription.activated' | 'invoice.paid' | 'invoice.payment_failed' | 'subscription.cancelled';

// Normalized shape every provider webhook is translated into before the billing domain applies it.
export interface PaymentWebhookEvent {
  type: PaymentEventType;
  provider: PaymentProviderName;
  externalEventId?: string;
  organizationId?: string;
  invoiceId?: string;
  externalInvoiceId?: string;
  externalCustomerId?: string;
  externalSubscriptionId?: string;
  amountMinor?: number;
  currency?: string;
  occurredAt: Date;
}

export interface CheckoutOrganization {
  id: string;
  name: string;
}

export interface CheckoutPlan {
  key: string;
  name: string;
  currency: string;
  priceMonthlyMinor: number;
  priceAnnualMinor: number;
}

export interface CheckoutContext {
  invoiceId: string;
  amountMinor: number;
  successUrl: string;
  cancelUrl: string;
}

export interface CheckoutSession {
  url: string;
  externalId: string;
}

export interface PaymentProvider {
  readonly name: PaymentProviderName;
  isEnabled(): boolean;
  createCheckoutSession(
    organization: CheckoutOrganization,
    plan: CheckoutPlan,
    interval: BillingInterval,
    context: CheckoutContext,
  ): Promise<CheckoutSession>;
  parseWebhook(rawBody: Buffer, headers: Record<string, string>): PaymentWebhookEvent[];
}

export function planAmountMinor(plan: CheckoutPlan, interval: BillingInterval): number {
  return interval === BillingInterval.ANNUAL ? plan.priceAnnualMinor : plan.priceMonthlyMinor;
}

export function lowerCaseHeaders(
  headers: Record<string, string | string[] | undefined>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (typeof value === 'string') {
      out[key.toLowerCase()] = value;
    } else if (Array.isArray(value) && value.length > 0) {
      out[key.toLowerCase()] = value[0];
    }
  }
  return out;
}
