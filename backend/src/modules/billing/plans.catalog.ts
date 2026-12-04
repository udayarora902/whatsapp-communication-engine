import { Prisma } from '@prisma/client';

// Plan limits are stored as JSON on the Plan row so the catalog can evolve without migrations.
// Every reader goes through readPlanLimits so missing keys fall back to safe defaults.
export interface PlanLimits {
  contacts: number;
  members: number;
  channels: number;
  messagesPerMonth: number;
  aiRunsPerMonth: number;
  workflows: number;
  campaignsPerMonth: number;
  apiRequestsPerMonth: number;
}

export type EntityLimitKey = 'contacts' | 'members' | 'channels' | 'workflows';

export interface PlanDefinition {
  key: string;
  name: string;
  priceMonthlyMinor: number;
  priceAnnualMinor: number;
  currency: string;
  trialDays: number;
  limits: PlanLimits;
  features: Record<string, unknown>;
}

export const DEFAULT_PLAN_LIMITS: PlanLimits = {
  contacts: 500,
  members: 2,
  channels: 1,
  messagesPerMonth: 1000,
  aiRunsPerMonth: 100,
  workflows: 3,
  campaignsPerMonth: 5,
  apiRequestsPerMonth: 10000,
};

// A limit at or above this value is treated as unlimited when rendering percentages.
export const UNLIMITED_THRESHOLD = 1_000_000_000;

export const PLAN_KEYS = {
  FREE: 'free',
  STARTER: 'starter',
  GROWTH: 'growth',
  ENTERPRISE: 'enterprise',
} as const;

export const DEFAULT_SIGNUP_PLAN_KEY = PLAN_KEYS.STARTER;

// Order matters: the index is the plan rank used to tell upgrades from downgrades.
export const PLAN_CATALOG: PlanDefinition[] = [
  {
    key: PLAN_KEYS.FREE,
    name: 'Free',
    priceMonthlyMinor: 0,
    priceAnnualMinor: 0,
    currency: 'INR',
    trialDays: 0,
    limits: { ...DEFAULT_PLAN_LIMITS },
    features: { support: 'community', customPricing: false },
  },
  {
    key: PLAN_KEYS.STARTER,
    name: 'Starter',
    // Minor units: 299900 paise is Rs 2,999.
    priceMonthlyMinor: 299900,
    priceAnnualMinor: 2999000,
    currency: 'INR',
    trialDays: 14,
    limits: {
      contacts: 5000,
      members: 5,
      channels: 2,
      messagesPerMonth: 20000,
      aiRunsPerMonth: 2000,
      workflows: 20,
      campaignsPerMonth: 50,
      apiRequestsPerMonth: 200000,
    },
    features: { support: 'email', customPricing: false },
  },
  {
    key: PLAN_KEYS.GROWTH,
    name: 'Growth',
    priceMonthlyMinor: 999900,
    priceAnnualMinor: 9999000,
    currency: 'INR',
    trialDays: 14,
    limits: {
      contacts: 50000,
      members: 20,
      channels: 5,
      messagesPerMonth: 200000,
      aiRunsPerMonth: 20000,
      workflows: 100,
      campaignsPerMonth: 500,
      apiRequestsPerMonth: 2000000,
    },
    features: { support: 'priority', customPricing: false },
  },
  {
    key: PLAN_KEYS.ENTERPRISE,
    name: 'Enterprise',
    priceMonthlyMinor: 0,
    priceAnnualMinor: 0,
    currency: 'INR',
    trialDays: 14,
    limits: {
      contacts: UNLIMITED_THRESHOLD,
      members: UNLIMITED_THRESHOLD,
      channels: UNLIMITED_THRESHOLD,
      messagesPerMonth: UNLIMITED_THRESHOLD,
      aiRunsPerMonth: UNLIMITED_THRESHOLD,
      workflows: UNLIMITED_THRESHOLD,
      campaignsPerMonth: UNLIMITED_THRESHOLD,
      apiRequestsPerMonth: UNLIMITED_THRESHOLD,
    },
    features: { support: 'dedicated', customPricing: true, sla: true },
  },
];

export function findPlanDefinition(key: string): PlanDefinition | undefined {
  return PLAN_CATALOG.find((p) => p.key === key);
}

export function planRank(key: string): number {
  return PLAN_CATALOG.findIndex((p) => p.key === key);
}

// Returns a positive number when target is a bigger plan than current, negative for a downgrade.
export function comparePlans(
  current: { key: string; priceMonthlyMinor: number },
  target: { key: string; priceMonthlyMinor: number },
): number {
  const currentRank = planRank(current.key);
  const targetRank = planRank(target.key);
  if (currentRank >= 0 && targetRank >= 0) {
    return targetRank - currentRank;
  }
  return target.priceMonthlyMinor - current.priceMonthlyMinor;
}

export function readPlanLimits(value: Prisma.JsonValue | null | undefined): PlanLimits {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const out: PlanLimits = { ...DEFAULT_PLAN_LIMITS };
  for (const key of Object.keys(DEFAULT_PLAN_LIMITS) as Array<keyof PlanLimits>) {
    const raw = (source as Record<string, unknown>)[key];
    if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
      out[key] = Math.floor(raw);
    }
  }
  return out;
}

export function isUnlimited(limit: number): boolean {
  return limit >= UNLIMITED_THRESHOLD;
}

export function planUpsertData(plan: PlanDefinition) {
  return {
    name: plan.name,
    priceMonthlyMinor: plan.priceMonthlyMinor,
    priceAnnualMinor: plan.priceAnnualMinor,
    currency: plan.currency,
    trialDays: plan.trialDays,
    limits: plan.limits as unknown as Prisma.InputJsonValue,
    features: plan.features as Prisma.InputJsonValue,
    isActive: true,
  };
}
