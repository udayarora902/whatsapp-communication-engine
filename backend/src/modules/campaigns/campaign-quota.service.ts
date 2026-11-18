import { Injectable } from '@nestjs/common';
import { PrismaService, TransactionClient } from '../../infra/prisma/prisma.service';
import { BillingService } from '../billing/billing.service';

export function startOfUtcMonth(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

// Enforces Plan.limits.campaignsPerMonth. A campaign counts once it has been started in the current
// UTC month: startedAt is set on RUNNING, and campaigns still QUEUING have no startedAt yet, so
// they are counted through their status to close the gap between start and the first batch.
@Injectable()
export class CampaignQuotaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
  ) {}

  startedThisMonth(
    organizationId: string,
    excludeId?: string,
    now = new Date(),
    client: TransactionClient = this.prisma,
  ): Promise<number> {
    return client.campaign.count({
      where: {
        organizationId,
        ...(excludeId ? { NOT: { id: excludeId } } : {}),
        OR: [{ startedAt: { gte: startOfUtcMonth(now) } }, { startedAt: null, status: 'QUEUING' }],
      },
    });
  }

  async assertCanStart(organizationId: string, campaignId: string): Promise<void> {
    const count = await this.startedThisMonth(organizationId, campaignId);
    await this.billing.assertEntityLimit(organizationId, 'campaignsPerMonth', count);
  }

  // Count and state change run under a transaction scoped advisory lock keyed on the organization,
  // so two concurrent starts cannot both see the last free slot. The plan snapshot is warmed first
  // because the limit check must not wait for a second pooled connection while holding the lock.
  async withStartLock<T>(
    organizationId: string,
    campaignId: string,
    transition: (tx: TransactionClient) => Promise<T>,
  ): Promise<T> {
    await this.billing.getSnapshot(organizationId);
    return this.prisma.runInTransaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${organizationId}::text))`;
      const count = await this.startedThisMonth(organizationId, campaignId, new Date(), tx);
      await this.billing.assertEntityLimit(organizationId, 'campaignsPerMonth', count);
      return transition(tx);
    });
  }
}
