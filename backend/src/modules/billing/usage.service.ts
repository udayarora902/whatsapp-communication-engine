import { Injectable } from '@nestjs/common';
import { Prisma, UsageMeter } from '@prisma/client';
import { EVENTS } from '../../common/events/event-names';
import { DomainEventPublisher } from '../../common/events/domain-event.publisher';
import { ValidationDomainError } from '../../common/errors/domain.errors';
import { periodKey } from '../../common/utils/slug';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { RedisService } from '../../infra/redis/redis.service';
import { BillingService } from './billing.service';
import { UsageThresholdsService } from './usage-thresholds.service';
import { isValidPeriodKey, recentPeriodKeys, USAGE_COUNTER_TTL_SECONDS } from './billing-periods';
import { SubscriptionInactiveError, UsageLimitExceededError } from './billing.errors';
import { PLAN_KEYS } from './plans.catalog';
import {
  evaluateSubscriptionGate,
  exceedsLimit,
  meterLimit,
  usagePercentage,
} from './usage-limits';

export interface RecordUsageInput {
  organizationId: string;
  meter: UsageMeter;
  quantity: number;
  referenceType?: string;
  referenceId?: string;
  idempotencyKey?: string;
  metadata?: Record<string, unknown>;
}

export interface MeterSummary {
  total: number;
  limit: number | null;
  percentage: number | null;
}

export interface UsageSummary {
  period: string;
  planKey: string;
  meters: Record<UsageMeter, MeterSummary>;
}

export interface UsageHistoryEntry {
  period: string;
  meters: Record<UsageMeter, number>;
}

export const ALL_METERS = Object.values(UsageMeter);

// Append-only ledger. Rows are never updated or deleted; Redis counters are a derived cache.
// The ledger counts volumes only and never carries WhatsApp conversation pricing.
@Injectable()
export class UsageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly billing: BillingService,
    private readonly thresholds: UsageThresholdsService,
    private readonly events: DomainEventPublisher,
  ) {}

  async record(input: RecordUsageInput): Promise<void> {
    if (!Number.isInteger(input.quantity) || input.quantity <= 0) {
      throw new ValidationDomainError('Usage quantity must be a positive integer');
    }
    const period = periodKey();
    // skipDuplicates turns a repeated idempotency key into a silent no-op via the unique constraint.
    const inserted = await this.prisma.usageLedgerEntry.createMany({
      data: [
        {
          organizationId: input.organizationId,
          meter: input.meter,
          quantity: input.quantity,
          referenceType: input.referenceType,
          referenceId: input.referenceId,
          idempotencyKey: input.idempotencyKey,
          periodKey: period,
          metadata: (input.metadata ?? {}) as Prisma.InputJsonValue,
        },
      ],
      skipDuplicates: true,
    });
    if (inserted.count === 0) {
      return;
    }
    const total = await this.incrementCounter(
      input.organizationId,
      input.meter,
      period,
      input.quantity,
    );
    this.events.publish(EVENTS.USAGE_RECORDED, input.organizationId, {
      meter: input.meter,
      quantity: input.quantity,
      periodKey: period,
      total,
    });
    await this.thresholds.check(
      input.organizationId,
      input.meter,
      period,
      total - input.quantity,
      total,
    );
  }

  async assertWithinLimit(
    organizationId: string,
    meter: UsageMeter,
    additional: number,
  ): Promise<void> {
    const snapshot = await this.billing.getSnapshot(organizationId);
    const gate = evaluateSubscriptionGate(snapshot);
    if (!gate.ok) {
      throw new SubscriptionInactiveError({
        status: snapshot.status,
        reason: gate.reason,
        planKey: snapshot.planKey,
      });
    }
    if (snapshot.planKey === PLAN_KEYS.ENTERPRISE) {
      return;
    }
    const limit = meterLimit(snapshot.limits, meter);
    if (limit === null) {
      return;
    }
    const period = periodKey();
    const total = await this.readCounter(organizationId, meter, period);
    if (exceedsLimit(total, additional, limit)) {
      throw new UsageLimitExceededError({
        meter,
        period,
        total,
        additional,
        limit,
        planKey: snapshot.planKey,
      });
    }
  }

  // The ledger is the source of truth; the Redis counters are refreshed from it on every summary read.
  async getUsageSummary(organizationId: string, period = periodKey()): Promise<UsageSummary> {
    if (!isValidPeriodKey(period)) {
      throw new ValidationDomainError('Period must be formatted as YYYY-MM');
    }
    const [snapshot, rows] = await Promise.all([
      this.billing.getSnapshot(organizationId),
      this.prisma.usageLedgerEntry.groupBy({
        by: ['meter'],
        where: { organizationId, periodKey: period },
        _sum: { quantity: true },
      }),
    ]);
    const totals = new Map(rows.map((r) => [r.meter, r._sum.quantity ?? 0]));
    const meters = {} as Record<UsageMeter, MeterSummary>;
    for (const meter of ALL_METERS) {
      const total = totals.get(meter) ?? 0;
      const limit =
        snapshot.planKey === PLAN_KEYS.ENTERPRISE ? null : meterLimit(snapshot.limits, meter);
      meters[meter] = { total, limit, percentage: usagePercentage(total, limit) };
    }
    await this.reconcileCounters(organizationId, period, meters);
    return { period, planKey: snapshot.planKey, meters };
  }

  async getUsageHistory(organizationId: string, months: number): Promise<UsageHistoryEntry[]> {
    const periods = recentPeriodKeys(months);
    const rows = await this.prisma.usageLedgerEntry.groupBy({
      by: ['meter', 'periodKey'],
      where: { organizationId, periodKey: { in: periods } },
      _sum: { quantity: true },
    });
    return periods.map((period) => {
      const meters = Object.fromEntries(ALL_METERS.map((m) => [m, 0])) as Record<
        UsageMeter,
        number
      >;
      for (const row of rows) {
        if (row.periodKey === period) {
          meters[row.meter] = row._sum.quantity ?? 0;
        }
      }
      return { period, meters };
    });
  }

  private counterKey(organizationId: string, meter: UsageMeter, period: string): string {
    return this.redis.key('usage', organizationId, meter, period);
  }

  private async incrementCounter(
    organizationId: string,
    meter: UsageMeter,
    period: string,
    by: number,
  ): Promise<number> {
    const key = this.counterKey(organizationId, meter, period);
    const results = await this.redis.client
      .multi()
      .incrby(key, by)
      .expire(key, USAGE_COUNTER_TTL_SECONDS)
      .exec();
    const value = results?.[0]?.[1];
    return typeof value === 'number' ? value : Number(value ?? by);
  }

  private async readCounter(
    organizationId: string,
    meter: UsageMeter,
    period: string,
  ): Promise<number> {
    const key = this.counterKey(organizationId, meter, period);
    const cached = await this.redis.client.get(key);
    if (cached !== null) {
      return Number(cached);
    }
    const agg = await this.prisma.usageLedgerEntry.aggregate({
      where: { organizationId, meter, periodKey: period },
      _sum: { quantity: true },
    });
    const total = agg._sum.quantity ?? 0;
    await this.redis.client.set(key, String(total), 'EX', USAGE_COUNTER_TTL_SECONDS);
    return total;
  }

  private async reconcileCounters(
    organizationId: string,
    period: string,
    meters: Record<UsageMeter, MeterSummary>,
  ): Promise<void> {
    const pipeline = this.redis.client.multi();
    for (const meter of ALL_METERS) {
      pipeline.set(
        this.counterKey(organizationId, meter, period),
        String(meters[meter].total),
        'EX',
        USAGE_COUNTER_TTL_SECONDS,
      );
    }
    await pipeline.exec();
  }
}

export { meterLabel } from './usage-thresholds.service';
