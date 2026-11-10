import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service';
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

  startedThisMonth(organizationId: string, excludeId?: string, now = new Date()): Promise<number> {
    return this.prisma.campaign.count({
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
}
