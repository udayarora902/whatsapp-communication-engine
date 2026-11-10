import { Injectable } from '@nestjs/common';
import { BillingInterval } from '@prisma/client';
import { InvalidStateDomainError, NotFoundDomainError } from '../../../common/errors/domain.errors';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { appUrl } from '../billing-env';
import { BillingService } from '../billing.service';
import { addInterval } from '../billing-periods';
import { InvoicesService } from '../invoices.service';
import { PaymentProviderName, planAmountMinor } from './payment-provider.interface';
import { PaymentProviderRegistry } from './payment-provider.registry';

export interface CheckoutResult {
  provider: PaymentProviderName;
  url: string;
  externalId: string;
  invoiceId: string;
  amountMinor: number;
  currency: string;
}

// Checkout opens an invoice for the requested plan first so the provider webhook has something to
// mark as paid. The subscription itself only changes when the payment event arrives.
@Injectable()
export class CheckoutService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
    private readonly invoices: InvoicesService,
    private readonly providers: PaymentProviderRegistry,
  ) {}

  async createCheckout(
    organizationId: string,
    planKey: string,
    interval: BillingInterval,
    providerName?: PaymentProviderName,
  ): Promise<CheckoutResult> {
    // Cancelled and expired subscriptions are reactivated through checkout too, so only the plan matters.
    await this.billing.ensureSubscription(organizationId);
    const plan = await this.billing.requirePlan(planKey);
    const amount = planAmountMinor(plan, interval);
    if (amount <= 0) {
      throw new InvalidStateDomainError(
        'This plan has no fixed price and cannot be purchased through checkout',
        {
          planKey,
        },
      );
    }
    const organization = await this.prisma.organization.findFirst({
      where: { id: organizationId },
      select: { id: true, name: true },
    });
    if (!organization) {
      throw new NotFoundDomainError('Organization', organizationId);
    }
    const provider = providerName
      ? this.providers.resolve(providerName)
      : this.providers.resolveDefault();
    const periodStart = new Date();
    const invoice = await this.invoices.createPlanInvoice({
      organizationId,
      plan,
      billingInterval: interval,
      periodStart,
      periodEnd: addInterval(periodStart, interval),
    });
    const base = appUrl().replace(/\/$/, '');
    // The invoice total includes GST, so the provider charges exactly what the invoice shows.
    const session = await provider.createCheckoutSession(organization, plan, interval, {
      invoiceId: invoice.id,
      amountMinor: invoice.totalMinor,
      successUrl: `${base}/billing/checkout/success?invoice=${invoice.id}`,
      cancelUrl: `${base}/billing/checkout/cancel?invoice=${invoice.id}`,
    });
    await this.invoices.attachExternalId(organizationId, invoice.id, session.externalId);
    return {
      provider: provider.name,
      url: session.url,
      externalId: session.externalId,
      invoiceId: invoice.id,
      amountMinor: invoice.totalMinor,
      currency: plan.currency,
    };
  }
}
