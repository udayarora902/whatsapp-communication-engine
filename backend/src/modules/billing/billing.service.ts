import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { BillingInterval, Plan, Prisma, Subscription, SubscriptionStatus } from '@prisma/client';
import { NotFoundDomainError } from '../../common/errors/domain.errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { CacheService } from '../../infra/redis/cache.service';
import { RedisService } from '../../infra/redis/redis.service';
import { addDays, addInterval } from './billing-periods';
import { PlanLimitExceededError, PlanNotFoundError } from './billing.errors';
import {
  DEFAULT_SIGNUP_PLAN_KEY,
  EntityLimitKey,
  isUnlimited,
  PLAN_CATALOG,
  PLAN_KEYS,
  PlanLimits,
  planRank,
  planUpsertData,
  readPlanLimits,
} from './plans.catalog';

export type SubscriptionWithPlan = Subscription & { plan: Plan };

export interface SubscriptionSnapshot {
  subscriptionId: string;
  status: SubscriptionStatus;
  planKey: string;
  trialEndsAt: string | null;
  currentPeriodEnd: string;
  limits: PlanLimits;
}

export interface PlanView {
  id: string;
  key: string;
  name: string;
  currency: string;
  priceMonthlyMinor: number;
  priceAnnualMinor: number;
  trialDays: number;
  limits: PlanLimits;
  features: Prisma.JsonValue;
}

const SNAPSHOT_TTL_SECONDS = 30;
const NEAR_LIMIT_RATIO = 0.9;

const INCR_IF_EXISTS =
  "if redis.call('exists', KEYS[1]) == 1 then return redis.call('incrby', KEYS[1], ARGV[1]) end return nil";

export type CountLimitKey = EntityLimitKey | 'campaignsPerMonth';

@Injectable()
export class BillingService implements OnModuleInit {
  private readonly logger = new Logger(BillingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
    private readonly redis: RedisService,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.ensurePlansSeeded();
    } catch (error) {
      this.logger.warn(`Plan catalog could not be seeded on startup: ${(error as Error).message}`);
    }
  }

  // Idempotent: the same catalog is applied by prisma/seed.ts and on every boot.
  async ensurePlansSeeded(): Promise<void> {
    for (const plan of PLAN_CATALOG) {
      const data = planUpsertData(plan);
      await this.prisma.plan.upsert({
        where: { key: plan.key },
        create: { key: plan.key, ...data },
        update: data,
      });
    }
  }

  async listPlans(): Promise<PlanView[]> {
    let plans = await this.prisma.plan.findMany({ where: { isActive: true } });
    if (plans.length === 0) {
      // Fresh or truncated databases: the catalog is reapplied on first read.
      await this.ensurePlansSeeded();
      plans = await this.prisma.plan.findMany({ where: { isActive: true } });
    }
    return plans
      .sort(
        (a, b) => planRank(a.key) - planRank(b.key) || a.priceMonthlyMinor - b.priceMonthlyMinor,
      )
      .map((p) => this.toPlanView(p));
  }

  async requirePlan(key: string): Promise<Plan> {
    let plan = await this.prisma.plan.findUnique({ where: { key } });
    if (!plan && PLAN_CATALOG.some((p) => p.key === key)) {
      await this.ensurePlansSeeded();
      plan = await this.prisma.plan.findUnique({ where: { key } });
    }
    if (!plan || !plan.isActive) {
      throw new PlanNotFoundError(key);
    }
    return plan;
  }

  // Organizations are created without a subscription, so the first billing read creates a starter trial.
  async ensureSubscription(organizationId: string): Promise<SubscriptionWithPlan> {
    const existing = await this.prisma.subscription.findUnique({
      where: { organizationId },
      include: { plan: true },
    });
    if (existing) {
      return existing;
    }
    const plan = await this.requirePlan(DEFAULT_SIGNUP_PLAN_KEY);
    const now = new Date();
    try {
      return await this.prisma.subscription.create({
        data: {
          organizationId,
          planId: plan.id,
          status: plan.trialDays > 0 ? SubscriptionStatus.TRIALING : SubscriptionStatus.ACTIVE,
          billingInterval: BillingInterval.MONTHLY,
          currentPeriodStart: now,
          currentPeriodEnd: addInterval(now, BillingInterval.MONTHLY),
          trialEndsAt: plan.trialDays > 0 ? addDays(now, plan.trialDays) : null,
        },
        include: { plan: true },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === 'P2002') {
          const raced = await this.prisma.subscription.findUnique({
            where: { organizationId },
            include: { plan: true },
          });
          if (raced) {
            return raced;
          }
        }
        if (error.code === 'P2003') {
          throw new NotFoundDomainError('Organization', organizationId);
        }
      }
      throw error;
    }
  }

  // Hot path for usage enforcement. Cached briefly and invalidated by every subscription mutation.
  getSnapshot(organizationId: string): Promise<SubscriptionSnapshot> {
    return this.cache.remember(
      `billing:snapshot:${organizationId}`,
      SNAPSHOT_TTL_SECONDS,
      async () => {
        const sub = await this.ensureSubscription(organizationId);
        return {
          subscriptionId: sub.id,
          status: sub.status,
          planKey: sub.plan.key,
          trialEndsAt: sub.trialEndsAt ? sub.trialEndsAt.toISOString() : null,
          currentPeriodEnd: sub.currentPeriodEnd.toISOString(),
          limits: readPlanLimits(sub.plan.limits),
        };
      },
    );
  }

  async invalidate(organizationId: string): Promise<void> {
    await this.cache.forget(`billing:snapshot:${organizationId}`);
  }

  // Other domains call this before creating a contact, member, channel or workflow.
  async assertEntityLimit(
    organizationId: string,
    kind: CountLimitKey,
    currentCount: number,
  ): Promise<void> {
    const snapshot = await this.getSnapshot(organizationId);
    if (snapshot.planKey === PLAN_KEYS.ENTERPRISE) {
      return;
    }
    const limit = snapshot.limits[kind];
    if (isUnlimited(limit)) {
      return;
    }
    if (currentCount + 1 > limit) {
      throw new PlanLimitExceededError({ kind, limit, currentCount, planKey: snapshot.planKey });
    }
  }

  // Hot path variant: the count is cached for 30 seconds while the tenant is comfortably below the
  // limit, and recounted from the database once it gets close, so the limit itself is exact.
  async assertLimitWithCount(
    organizationId: string,
    kind: CountLimitKey,
    counter: () => Promise<number>,
    adding = 1,
  ): Promise<void> {
    const snapshot = await this.getSnapshot(organizationId);
    const limit = snapshot.limits[kind];
    if (snapshot.planKey === PLAN_KEYS.ENTERPRISE || isUnlimited(limit)) {
      return;
    }
    const key = `billing:count:${organizationId}:${kind}`;
    let count = await this.cache.remember(key, SNAPSHOT_TTL_SECONDS, counter);
    if (count + adding > limit * NEAR_LIMIT_RATIO) {
      await this.cache.forget(key);
      count = await counter();
    }
    await this.assertEntityLimit(organizationId, kind, count + adding - 1);
    // Bumping the cached count makes a burst of creates inside the cache window converge on the
    // exact recount path instead of all passing against the same stale number.
    await this.redis.client
      .eval(INCR_IF_EXISTS, 1, this.redis.key('cache', key), String(adding))
      .catch(() => undefined);
  }

  // Remaining capacity for bulk paths such as CSV import. Null means unlimited.
  async remainingCapacity(
    organizationId: string,
    kind: CountLimitKey,
    currentCount: number,
  ): Promise<number | null> {
    const snapshot = await this.getSnapshot(organizationId);
    const limit = snapshot.limits[kind];
    if (snapshot.planKey === PLAN_KEYS.ENTERPRISE || isUnlimited(limit)) {
      return null;
    }
    return Math.max(0, limit - currentCount);
  }

  async forgetCount(organizationId: string, kind: CountLimitKey): Promise<void> {
    await this.cache.forget(`billing:count:${organizationId}:${kind}`);
  }

  async getOrganizationSettings(organizationId: string): Promise<Prisma.JsonValue> {
    const org = await this.prisma.organization.findFirst({
      where: { id: organizationId },
      select: { settings: true },
    });
    if (!org) {
      throw new NotFoundDomainError('Organization', organizationId);
    }
    return org.settings;
  }

  toPlanView(plan: Plan): PlanView {
    return {
      id: plan.id,
      key: plan.key,
      name: plan.name,
      currency: plan.currency,
      priceMonthlyMinor: plan.priceMonthlyMinor,
      priceAnnualMinor: plan.priceAnnualMinor,
      trialDays: plan.trialDays,
      limits: readPlanLimits(plan.limits),
      features: plan.features,
    };
  }
}
