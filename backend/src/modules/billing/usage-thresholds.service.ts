import { Injectable, Logger } from '@nestjs/common';
import { UsageMeter } from '@prisma/client';
import { RedisService } from '../../infra/redis/redis.service';
import { NotificationsService } from '../notifications/notifications.service';
import { BillingService, SubscriptionSnapshot } from './billing.service';
import { USAGE_COUNTER_TTL_SECONDS } from './billing-periods';
import { PLAN_KEYS } from './plans.catalog';
import { meterLimit, thresholdsCrossed, UsageThreshold } from './usage-limits';

export function meterLabel(meter: UsageMeter): string {
  return meter
    .toLowerCase()
    .split('_')
    .map((w, i) => (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(' ');
}

// Sends the 80 and 100 percent alerts. A Redis SETNX guard makes each alert fire once per meter,
// threshold and period even when many workers record usage concurrently.
@Injectable()
export class UsageThresholdsService {
  private readonly logger = new Logger(UsageThresholdsService.name);

  constructor(
    private readonly redis: RedisService,
    private readonly billing: BillingService,
    private readonly notifications: NotificationsService,
  ) {}

  async check(
    organizationId: string,
    meter: UsageMeter,
    period: string,
    previousTotal: number,
    newTotal: number,
  ): Promise<void> {
    let snapshot: SubscriptionSnapshot;
    try {
      snapshot = await this.billing.getSnapshot(organizationId);
    } catch (error) {
      this.logger.warn(
        `Threshold check skipped for ${organizationId}: ${(error as Error).message}`,
      );
      return;
    }
    if (snapshot.planKey === PLAN_KEYS.ENTERPRISE) {
      return;
    }
    const limit = meterLimit(snapshot.limits, meter);
    for (const pct of thresholdsCrossed(previousTotal, newTotal, limit)) {
      await this.notify(organizationId, meter, period, pct, newTotal, limit ?? 0, snapshot.planKey);
    }
  }

  private async notify(
    organizationId: string,
    meter: UsageMeter,
    period: string,
    pct: UsageThreshold,
    total: number,
    limit: number,
    planKey: string,
  ): Promise<void> {
    const guard = this.redis.key('usage', 'threshold', organizationId, meter, period, String(pct));
    const first = await this.redis.client.set(guard, '1', 'EX', USAGE_COUNTER_TTL_SECONDS, 'NX');
    if (first !== 'OK') {
      return;
    }
    const label = meterLabel(meter);
    try {
      await this.notifications.notify({
        organizationId,
        type: 'billing.usage_threshold',
        title: pct >= 100 ? `${label} limit reached` : `${label} at ${pct}% of plan limit`,
        body: `You have used ${total} of ${limit} ${label.toLowerCase()} included in the ${planKey} plan for ${period}.`,
        data: { email: true, meter, period, threshold: pct, total, limit, planKey },
      });
    } catch (error) {
      this.logger.error(
        `Usage threshold notification failed for ${organizationId}: ${(error as Error).message}`,
      );
    }
  }
}
