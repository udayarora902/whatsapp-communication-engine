import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SubscriptionStatus } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { BillingService, SubscriptionWithPlan } from './billing.service';
import { addInterval } from './billing-periods';
import { InvoicesService } from './invoices.service';
import { mergeBillingSettings, readBillingSettings } from './org-settings';
import { PLAN_KEYS } from './plans.catalog';

// State transitions driven by time rather than by a user. Called from the daily billing cron.
@Injectable()
export class SubscriptionLifecycleService {
  private readonly logger = new Logger(SubscriptionLifecycleService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
    private readonly invoices: InvoicesService,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService,
  ) {}

  // With billing.trialEndBehavior downgrade_free (the default) a trial that ends without a payment
  // moves to the free plan as ACTIVE, so the workspace keeps working within free limits. With expire
  // it becomes EXPIRED and usage is blocked until the team pays. A trial that already produced a
  // paid invoice simply becomes ACTIVE on its plan.
  async expireTrial(sub: SubscriptionWithPlan, now: Date): Promise<void> {
    const paid = await this.invoices.hasPaidInvoice(sub.organizationId);
    const behavior = this.config.get<string>('billing.trialEndBehavior') ?? 'downgrade_free';
    if (!paid && behavior === 'expire') {
      await this.prisma.subscription.update({
        where: { id: sub.id },
        data: { status: SubscriptionStatus.EXPIRED, cancelAtPeriodEnd: false },
      });
      await this.billing.invalidate(sub.organizationId);
      await this.notifications.notify({
        organizationId: sub.organizationId,
        type: 'billing.trial_ended',
        title: 'Your trial has ended',
        body: 'Choose a plan to keep sending messages and running automations.',
        data: { email: true, previousPlanKey: sub.plan.key, paid, expired: true },
      });
      return;
    }
    if (paid) {
      await this.prisma.subscription.update({
        where: { id: sub.id },
        data: { status: SubscriptionStatus.ACTIVE, trialEndsAt: null },
      });
    } else {
      const free = await this.billing.requirePlan(PLAN_KEYS.FREE);
      await this.prisma.subscription.update({
        where: { id: sub.id },
        data: {
          planId: free.id,
          status: SubscriptionStatus.ACTIVE,
          trialEndsAt: null,
          currentPeriodStart: now,
          currentPeriodEnd: addInterval(now, 'MONTHLY'),
          cancelAtPeriodEnd: false,
        },
      });
      await mergeBillingSettings(this.prisma, sub.organizationId, { pendingChange: null });
    }
    await this.billing.invalidate(sub.organizationId);
    await this.notifications.notify({
      organizationId: sub.organizationId,
      type: 'billing.trial_ended',
      title: paid
        ? 'Your trial has ended'
        : 'Your trial has ended and the workspace moved to the Free plan',
      body: paid
        ? `Your ${sub.plan.name} subscription is now active.`
        : 'Upgrade at any time to restore higher limits.',
      data: { email: true, previousPlanKey: sub.plan.key, paid },
    });
  }

  // A PAST_DUE subscription whose first failed payment is older than the grace window expires.
  // Usage enforcement already blocks EXPIRED, so this is the end of the dunning cycle.
  async expirePastDue(sub: SubscriptionWithPlan, now: Date): Promise<boolean> {
    const graceDays = this.config.get<number>('billing.pastDueGraceDays') ?? 7;
    const settings = await this.billing.getOrganizationSettings(sub.organizationId);
    const since = readBillingSettings(settings).pastDueSince;
    const failedAt = since ? new Date(since) : sub.updatedAt;
    const reference = Number.isNaN(failedAt.getTime()) ? sub.updatedAt : failedAt;
    if (now.getTime() - reference.getTime() < graceDays * 86_400_000) {
      return false;
    }
    const result = await this.prisma.subscription.updateMany({
      where: { id: sub.id, status: SubscriptionStatus.PAST_DUE },
      data: { status: SubscriptionStatus.EXPIRED, cancelAtPeriodEnd: false },
    });
    if (result.count === 0) {
      return false;
    }
    await mergeBillingSettings(this.prisma, sub.organizationId, {
      pastDueSince: null,
      pendingChange: null,
    });
    await this.billing.invalidate(sub.organizationId);
    const owner = await this.prisma.organizationMember.findFirst({
      where: { organizationId: sub.organizationId, status: 'ACTIVE', role: { key: 'owner' } },
      select: { userId: true },
      orderBy: { joinedAt: 'asc' },
    });
    await this.notifications.notify({
      organizationId: sub.organizationId,
      userId: owner?.userId,
      type: 'billing.subscription_expired',
      title: 'Your subscription has expired',
      body: `We could not collect payment within ${graceDays} days. Pay the open invoice or choose a plan to restore service.`,
      data: { email: true, planKey: sub.plan.key, pastDueSince: reference.toISOString() },
    });
    return true;
  }

  // Period rollover: cancel if requested, otherwise apply any scheduled plan change, advance the
  // period and open an invoice for the plan fee when the plan is paid.
  async rollPeriod(sub: SubscriptionWithPlan, now: Date): Promise<void> {
    if (sub.cancelAtPeriodEnd) {
      await this.prisma.subscription.update({
        where: { id: sub.id },
        data: { status: SubscriptionStatus.CANCELLED, cancelledAt: now, cancelAtPeriodEnd: false },
      });
      await this.billing.invalidate(sub.organizationId);
      await this.notifications.notify({
        organizationId: sub.organizationId,
        type: 'billing.subscription_cancelled',
        title: 'Your subscription has ended',
        body: 'The subscription was cancelled at the end of the billing period as requested.',
        data: { email: true },
      });
      return;
    }
    const settings = await this.billing.getOrganizationSettings(sub.organizationId);
    const pending = readBillingSettings(settings).pendingChange;
    let plan = sub.plan;
    let interval = sub.billingInterval;
    if (pending) {
      try {
        plan = await this.billing.requirePlan(pending.planKey);
        interval = pending.billingInterval;
      } catch (error) {
        this.logger.warn(
          `Pending plan ${pending.planKey} unavailable for ${sub.organizationId}: ${(error as Error).message}`,
        );
      }
    }
    const periodStart = sub.currentPeriodEnd;
    const periodEnd = addInterval(periodStart, interval);
    const isFree = plan.priceMonthlyMinor === 0 && plan.priceAnnualMinor === 0;
    await this.prisma.runInTransaction(async (tx) => {
      await tx.subscription.update({
        where: { id: sub.id },
        data: {
          planId: plan.id,
          billingInterval: interval,
          currentPeriodStart: periodStart,
          currentPeriodEnd: periodEnd,
        },
      });
      if (!isFree) {
        const invoice = await this.invoices.createPlanInvoice(
          {
            organizationId: sub.organizationId,
            plan,
            billingInterval: interval,
            periodStart,
            periodEnd,
          },
          tx,
        );
        await this.notifications.notify({
          organizationId: sub.organizationId,
          type: 'billing.invoice_created',
          title: `Invoice ${invoice.number} is ready`,
          body: `Your ${plan.name} plan fee for the new billing period is due by ${invoice.dueAt?.toISOString().slice(0, 10)}.`,
          data: {
            email: true,
            invoiceId: invoice.id,
            number: invoice.number,
            totalMinor: invoice.totalMinor,
          },
        });
      }
    });
    if (pending) {
      await mergeBillingSettings(this.prisma, sub.organizationId, { pendingChange: null });
    }
    await this.billing.invalidate(sub.organizationId);
  }
}
