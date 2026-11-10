import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma, SubscriptionStatus } from '@prisma/client';
import { periodKey } from '../../common/utils/slug';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { DistributedLockService } from '../../infra/redis/distributed-lock.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SubscriptionWithPlan } from './billing.service';
import { recentPeriodKeys } from './billing-periods';
import { SubscriptionLifecycleService } from './subscription-lifecycle.service';
import { meterLabel, UsageService } from './usage.service';

const BATCH = 200;
const LOCK_TTL_MS = 10 * 60 * 1000;

@Injectable()
export class BillingCron {
  private readonly logger = new Logger(BillingCron.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly locks: DistributedLockService,
    private readonly lifecycle: SubscriptionLifecycleService,
    private readonly usage: UsageService,
    private readonly notifications: NotificationsService,
  ) {}

  @Cron('15 2 * * *', { name: 'billing-daily' })
  async runDaily(): Promise<void> {
    const handle = await this.locks.acquire('billing:daily', LOCK_TTL_MS);
    if (!handle) {
      this.logger.debug('Billing daily job already running on another worker');
      return;
    }
    try {
      const now = new Date();
      const expired = await this.forEachSubscription(
        { status: SubscriptionStatus.TRIALING, trialEndsAt: { lte: now } },
        (sub) => this.lifecycle.expireTrial(sub, now),
      );
      const rolled = await this.forEachSubscription(
        { status: SubscriptionStatus.ACTIVE, currentPeriodEnd: { lte: now } },
        (sub) => this.lifecycle.rollPeriod(sub, now),
      );
      const pastDueExpired = await this.countWhere({ status: SubscriptionStatus.PAST_DUE }, (sub) =>
        this.lifecycle.expirePastDue(sub, now),
      );
      let summaries = 0;
      if (now.getUTCDate() === 1) {
        summaries = await this.sendUsageSummaries(now);
      }
      this.logger.log(
        `Billing daily job: ${expired} trials expired, ${rolled} periods rolled, ${pastDueExpired} past due expired, ${summaries} usage summaries`,
      );
    } finally {
      await handle.release();
    }
  }

  // Monthly usage summary sent on the first day of the month for the month that just closed.
  private async sendUsageSummaries(now: Date): Promise<number> {
    const previousPeriod = recentPeriodKeys(2, now)[1];
    return this.forEachSubscription(
      {
        status: {
          in: [SubscriptionStatus.ACTIVE, SubscriptionStatus.TRIALING, SubscriptionStatus.PAST_DUE],
        },
      },
      async (sub) => {
        const summary = await this.usage.getUsageSummary(sub.organizationId, previousPeriod);
        const lines = Object.entries(summary.meters)
          .filter(([, m]) => m.total > 0)
          .map(
            ([meter, m]) =>
              `${meterLabel(meter as never)}: ${m.total}${m.limit !== null ? ` of ${m.limit}` : ''}`,
          );
        if (lines.length === 0) {
          return;
        }
        await this.notifications.notify({
          organizationId: sub.organizationId,
          type: 'billing.usage_summary',
          title: `Usage summary for ${previousPeriod}`,
          body: lines.join('. '),
          data: {
            email: true,
            period: previousPeriod,
            meters: summary.meters,
            currentPeriod: periodKey(now),
          },
        });
      },
    );
  }

  private async countWhere(
    where: Prisma.SubscriptionWhereInput,
    fn: (sub: SubscriptionWithPlan) => Promise<boolean>,
  ): Promise<number> {
    let changed = 0;
    await this.forEachSubscription(where, async (sub) => {
      if (await fn(sub)) {
        changed += 1;
      }
    });
    return changed;
  }

  // Cursor pagination keeps memory flat regardless of tenant count, and one failing tenant never
  // blocks the others.
  private async forEachSubscription(
    where: Prisma.SubscriptionWhereInput,
    fn: (sub: SubscriptionWithPlan) => Promise<void>,
  ): Promise<number> {
    let cursor: string | undefined;
    let processed = 0;
    for (;;) {
      const batch = await this.prisma.subscription.findMany({
        where,
        include: { plan: true },
        orderBy: { id: 'asc' },
        take: BATCH,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      });
      if (batch.length === 0) {
        return processed;
      }
      for (const sub of batch) {
        try {
          await fn(sub);
          processed += 1;
        } catch (error) {
          this.logger.error(
            `Billing job failed for organization ${sub.organizationId}: ${(error as Error).message}`,
          );
        }
      }
      cursor = batch[batch.length - 1].id;
      if (batch.length < BATCH) {
        return processed;
      }
    }
  }
}
