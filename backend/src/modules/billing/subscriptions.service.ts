import { Injectable } from '@nestjs/common';
import { BillingInterval, Invoice, Plan, SubscriptionStatus } from '@prisma/client';
import { InvalidStateDomainError } from '../../common/errors/domain.errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { BillingService, PlanView, SubscriptionWithPlan } from './billing.service';
import { addInterval } from './billing-periods';
import { InvoicesService } from './invoices.service';
import { InvoiceCreditInput } from './invoicing/invoice-lines';
import { computeProrationCredit } from './invoicing/proration';
import { mergeBillingSettings, PendingPlanChange, readBillingSettings } from './org-settings';
import { comparePlans } from './plans.catalog';
import { UsageService, UsageSummary } from './usage.service';

export interface SubscriptionView {
  id: string;
  status: SubscriptionStatus;
  billingInterval: BillingInterval;
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  trialEndsAt: Date | null;
  cancelAtPeriodEnd: boolean;
  cancelledAt: Date | null;
  paymentProvider: string | null;
  plan: PlanView;
  limits: PlanView['limits'];
  pendingChange: PendingPlanChange | null;
  usage: UsageSummary;
}

export interface ChangePlanResult {
  applied: 'immediate' | 'scheduled';
  subscription: SubscriptionView;
  invoice?: Invoice;
}

@Injectable()
export class SubscriptionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
    private readonly usage: UsageService,
    private readonly invoices: InvoicesService,
  ) {}

  async getView(organizationId: string): Promise<SubscriptionView> {
    const [sub, settings, usage] = await Promise.all([
      this.billing.ensureSubscription(organizationId),
      this.billing.getOrganizationSettings(organizationId),
      this.usage.getUsageSummary(organizationId),
    ]);
    const plan = this.billing.toPlanView(sub.plan);
    return {
      id: sub.id,
      status: sub.status,
      billingInterval: sub.billingInterval,
      currentPeriodStart: sub.currentPeriodStart,
      currentPeriodEnd: sub.currentPeriodEnd,
      trialEndsAt: sub.trialEndsAt,
      cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
      cancelledAt: sub.cancelledAt,
      paymentProvider: sub.paymentProvider,
      plan,
      limits: plan.limits,
      pendingChange: readBillingSettings(settings).pendingChange ?? null,
      usage,
    };
  }

  // Upgrades apply at once with a fresh period. Downgrades of a paid, active subscription are
  // scheduled for the period rollover so the customer keeps what they paid for. Trials and inactive
  // subscriptions have no paid period to protect, so any change applies immediately.
  async changePlan(
    organizationId: string,
    planKey: string,
    interval: BillingInterval,
  ): Promise<ChangePlanResult> {
    const sub = await this.billing.ensureSubscription(organizationId);
    const target = await this.billing.requirePlan(planKey);
    if (sub.planId === target.id && sub.billingInterval === interval) {
      throw new InvalidStateDomainError('The subscription is already on this plan and interval');
    }
    const direction = comparePlans(sub.plan, target);
    const protectedPeriod =
      sub.status === SubscriptionStatus.ACTIVE || sub.status === SubscriptionStatus.PAST_DUE;
    if (direction < 0 && protectedPeriod) {
      await mergeBillingSettings(this.prisma, organizationId, {
        pendingChange: {
          planKey: target.key,
          billingInterval: interval,
          requestedAt: new Date().toISOString(),
        },
      });
      return { applied: 'scheduled', subscription: await this.getView(organizationId) };
    }
    const invoice = await this.applyPlanNow(sub, target, interval);
    return { applied: 'immediate', subscription: await this.getView(organizationId), invoice };
  }

  async cancel(organizationId: string, atPeriodEnd: boolean): Promise<SubscriptionView> {
    const sub = await this.billing.ensureSubscription(organizationId);
    if (sub.status === SubscriptionStatus.CANCELLED) {
      throw new InvalidStateDomainError('The subscription is already cancelled');
    }
    await this.prisma.subscription.update({
      where: { id: sub.id },
      data: atPeriodEnd
        ? { cancelAtPeriodEnd: true }
        : {
            status: SubscriptionStatus.CANCELLED,
            cancelledAt: new Date(),
            cancelAtPeriodEnd: false,
          },
    });
    if (!atPeriodEnd) {
      await mergeBillingSettings(this.prisma, organizationId, { pendingChange: null });
    }
    await this.billing.invalidate(organizationId);
    return this.getView(organizationId);
  }

  // Resume undoes a scheduled cancellation, or reactivates a cancelled or expired subscription on
  // its current plan with a new period that starts now.
  async resume(organizationId: string): Promise<SubscriptionView> {
    const sub = await this.billing.ensureSubscription(organizationId);
    if (sub.cancelAtPeriodEnd && sub.status !== SubscriptionStatus.CANCELLED) {
      await this.prisma.subscription.update({
        where: { id: sub.id },
        data: { cancelAtPeriodEnd: false },
      });
    } else if (
      sub.status === SubscriptionStatus.CANCELLED ||
      sub.status === SubscriptionStatus.EXPIRED
    ) {
      await this.applyPlanNow(sub, sub.plan, sub.billingInterval);
    } else {
      throw new InvalidStateDomainError('There is nothing to resume on this subscription');
    }
    await this.billing.invalidate(organizationId);
    return this.getView(organizationId);
  }

  private async applyPlanNow(
    sub: SubscriptionWithPlan,
    target: Plan,
    interval: BillingInterval,
  ): Promise<Invoice | undefined> {
    const now = new Date();
    const periodEnd = addInterval(now, interval);
    const isFree = target.priceMonthlyMinor === 0 && target.priceAnnualMinor === 0;
    const keepTrial =
      sub.status === SubscriptionStatus.TRIALING &&
      !isFree &&
      !!sub.trialEndsAt &&
      sub.trialEndsAt > now;
    const status = keepTrial ? SubscriptionStatus.TRIALING : SubscriptionStatus.ACTIVE;
    const credit = this.prorationCredit(sub, now);
    let invoice: Invoice | undefined;
    await this.prisma.runInTransaction(async (tx) => {
      await tx.subscription.update({
        where: { id: sub.id },
        data: {
          planId: target.id,
          billingInterval: interval,
          status,
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
          trialEndsAt: keepTrial ? sub.trialEndsAt : null,
          cancelAtPeriodEnd: false,
          cancelledAt: null,
        },
      });
      if (!isFree && !keepTrial) {
        invoice = await this.invoices.createPlanInvoice(
          {
            organizationId: sub.organizationId,
            plan: target,
            billingInterval: interval,
            periodStart: now,
            periodEnd,
            credit,
          },
          tx,
        );
      }
    });
    await mergeBillingSettings(this.prisma, sub.organizationId, { pendingChange: null });
    await this.billing.invalidate(sub.organizationId);
    return invoice;
  }

  // Only an ACTIVE paid period has value left to credit. Trials, past due and reactivated
  // subscriptions never paid for the remainder of their period.
  private prorationCredit(sub: SubscriptionWithPlan, now: Date): InvoiceCreditInput | null {
    if (sub.status !== SubscriptionStatus.ACTIVE) {
      return null;
    }
    const oldAmountMinor =
      sub.billingInterval === BillingInterval.ANNUAL
        ? sub.plan.priceAnnualMinor
        : sub.plan.priceMonthlyMinor;
    const proration = computeProrationCredit({
      oldAmountMinor,
      periodStart: sub.currentPeriodStart,
      periodEnd: sub.currentPeriodEnd,
      now,
    });
    if (proration.creditMinor <= 0) {
      return null;
    }
    return {
      amountMinor: proration.creditMinor,
      description: `Unused ${sub.plan.name} plan (${proration.unusedDays} of ${proration.totalDays} days)`,
    };
  }
}
