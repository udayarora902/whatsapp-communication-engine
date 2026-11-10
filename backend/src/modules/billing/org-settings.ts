import { Prisma } from '@prisma/client';
import { PrismaService } from '../../infra/prisma/prisma.service';

export interface PendingPlanChange {
  planKey: string;
  billingInterval: 'MONTHLY' | 'ANNUAL';
  requestedAt: string;
}

export interface BillingSettings {
  pendingChange?: PendingPlanChange | null;
  // GST registration of the customer and its two letter state code (place of supply).
  gstin?: string | null;
  state?: string | null;
  // ISO timestamp of the first failed payment of the current dunning cycle.
  pastDueSince?: string | null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

// Subscription has no metadata column, so scheduled plan changes live under Organization.settings.billing.
// The merge happens in SQL so concurrent writers to other settings keys are never clobbered.
export async function mergeBillingSettings(
  prisma: PrismaService,
  organizationId: string,
  patch: BillingSettings,
): Promise<void> {
  const json = JSON.stringify(patch);
  await prisma.$executeRaw(Prisma.sql`
    UPDATE organizations
    SET settings = settings || jsonb_build_object(
      'billing', COALESCE(settings->'billing', '{}'::jsonb) || ${json}::jsonb
    )
    WHERE id = ${organizationId}::uuid`);
}

function optionalString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function readBillingSettings(
  settings: Prisma.JsonValue | null | undefined,
): BillingSettings {
  const billing = asRecord(asRecord(settings).billing);
  const pending = asRecord(billing.pendingChange);
  const common = {
    gstin: optionalString(billing.gstin),
    state: optionalString(billing.state),
    pastDueSince: optionalString(billing.pastDueSince),
  };
  if (typeof pending.planKey === 'string' && typeof pending.billingInterval === 'string') {
    return {
      ...common,
      pendingChange: {
        planKey: pending.planKey,
        billingInterval: pending.billingInterval === 'ANNUAL' ? 'ANNUAL' : 'MONTHLY',
        requestedAt:
          typeof pending.requestedAt === 'string' ? pending.requestedAt : new Date(0).toISOString(),
      },
    };
  }
  return { ...common, pendingChange: null };
}
