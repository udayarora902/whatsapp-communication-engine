import { Injectable, Logger } from '@nestjs/common';
import { CampaignRecipientStatus, Prisma } from '@prisma/client';
import { DomainEventPublisher } from '../../common/events/domain-event.publisher';
import { EVENTS } from '../../common/events/event-names';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  CampaignStats,
  REPLY_ATTRIBUTION_WINDOW_MS,
  REVENUE_ATTRIBUTION_WINDOW_MS,
} from './campaigns.contracts';
import { readAbConfig } from './ab/campaign-ab.types';
import { computeVariantMetrics } from './ab/campaign-ab-winner';
import { CampaignsService } from './campaigns.service';
import { CampaignLifecycleService } from './campaign-lifecycle.service';
import { computeStats, counterFields, readStats, statusesBelow } from './campaign-stats';
import { CampaignStatsQueries } from './campaign-stats.queries';

// Recipients in these statuses were handed to the provider, which is what "received" means for
// attribution. QUEUED is included because MOCK channels never report provider statuses.
const RECEIVED_STATUSES: CampaignRecipientStatus[] = [
  'QUEUED',
  'SENT',
  'DELIVERED',
  'READ',
  'REPLIED',
];

const TIMESTAMP_FIELD: Partial<
  Record<CampaignRecipientStatus, 'sentAt' | 'deliveredAt' | 'readAt' | 'failedAt'>
> = {
  SENT: 'sentAt',
  DELIVERED: 'deliveredAt',
  READ: 'readAt',
  FAILED: 'failedAt',
};

@Injectable()
export class CampaignStatsService {
  private readonly logger = new Logger(CampaignStatsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: DomainEventPublisher,
    private readonly notifications: NotificationsService,
    private readonly campaigns: CampaignsService,
    private readonly lifecycle: CampaignLifecycleService,
    private readonly queries: CampaignStatsQueries,
  ) {}

  // Counters come from grouped queries over campaign_recipients and are merged into the stats JSON
  // with a jsonb concatenation so concurrent attribution increments from listeners are never lost.
  async recompute(campaignId: string): Promise<CampaignStats> {
    const campaign = await this.prisma.campaign.findUnique({
      where: { id: campaignId },
      select: { stats: true, organizationId: true, abTest: true },
    });
    if (!campaign) {
      return computeStats({});
    }
    const breakdown = await this.queries.load(campaign.organizationId, campaignId);
    const isAb = readAbConfig(campaign.abTest) !== null;
    const stats = computeStats(breakdown.counts, readStats(campaign.stats), new Date(), {
      engagement: breakdown.engagement,
      variants: isAb
        ? Object.fromEntries(breakdown.variants.map((v) => [v.key, computeVariantMetrics(v)]))
        : undefined,
      holdoutPending: isAb ? breakdown.holdoutPending : undefined,
    });
    await this.prisma.$executeRaw`
      UPDATE campaigns SET stats = COALESCE(stats, '{}'::jsonb) || ${JSON.stringify(counterFields(stats))}::jsonb
      WHERE id = ${campaignId}::uuid AND "organizationId" = ${campaign.organizationId}::uuid`;
    return stats;
  }

  async getStats(organizationId: string, campaignId: string) {
    const campaign = await this.campaigns.findOrThrow(organizationId, campaignId);
    const stats = await this.recompute(campaign.id);
    return {
      campaignId: campaign.id,
      status: campaign.status,
      totalRecipients: campaign.totalRecipients,
      stats,
    };
  }

  // A campaign is complete once no recipient is still PENDING. QUEUED recipients belong to the
  // messaging domain from then on; their provider statuses keep flowing into the stats later.
  async checkCompletion(organizationId: string, campaignId: string): Promise<boolean> {
    const campaign = await this.prisma.campaign.findFirst({
      where: { id: campaignId, organizationId },
      select: { status: true, createdById: true, name: true },
    });
    if (!campaign || campaign.status !== 'RUNNING') {
      return false;
    }
    const pending = await this.prisma.campaignRecipient.count({
      where: { campaignId, status: 'PENDING' },
    });
    if (pending > 0) {
      return false;
    }
    const moved = await this.lifecycle.systemTransition(
      organizationId,
      campaignId,
      'RUNNING',
      'COMPLETED',
    );
    if (!moved) {
      return false;
    }
    const stats = await this.recompute(campaignId);
    this.events.publish(EVENTS.CAMPAIGN_COMPLETED, organizationId, {
      campaignId,
      stats: { ...stats },
    });
    await this.notifications.notify({
      organizationId,
      userId: campaign.createdById ?? undefined,
      type: 'campaign.completed',
      title: `Campaign "${campaign.name}" completed`,
      data: { campaignId, sent: stats.sent, failed: stats.failed },
    });
    return true;
  }

  // Provider status updates never move a recipient backwards and never touch terminal rows.
  async applyMessageStatus(
    organizationId: string,
    messageId: string,
    status: Extract<CampaignRecipientStatus, 'SENT' | 'DELIVERED' | 'READ' | 'FAILED'>,
    occurredAt: Date,
    error?: { code?: string; message?: string },
    campaignIdHint?: string,
  ): Promise<void> {
    // campaign_recipients has no index on messageId, so the campaign id is resolved first (from the
    // event or the message row) to keep the lookup on the (campaignId, status) index. Messages that
    // are not part of a campaign return early, which is the common case.
    let campaignId = campaignIdHint;
    if (!campaignId) {
      const message = await this.prisma.message.findFirst({
        where: { id: messageId, organizationId },
        select: { campaignId: true },
      });
      if (message && !message.campaignId) {
        return;
      }
      campaignId = message?.campaignId ?? undefined;
    }
    const recipient = await this.prisma.campaignRecipient.findFirst({
      where: { messageId, campaignId, campaign: { organizationId } },
      select: { id: true, campaignId: true, contactId: true, status: true },
    });
    if (!recipient) {
      return;
    }
    const field = TIMESTAMP_FIELD[status];
    const result = await this.prisma.campaignRecipient.updateMany({
      where: { id: recipient.id, status: { in: statusesBelow(status) } },
      data: {
        status,
        ...(field ? { [field]: occurredAt } : {}),
        errorCode: status === 'FAILED' ? error?.code?.slice(0, 64) : undefined,
        errorMessage: status === 'FAILED' ? error?.message?.slice(0, 500) : undefined,
      },
    });
    if (result.count > 0) {
      this.events.publish(EVENTS.CAMPAIGN_RECIPIENT_UPDATED, organizationId, {
        campaignId: recipient.campaignId,
        contactId: recipient.contactId,
        recipientId: recipient.id,
        status,
      });
    }
  }

  // Reply attribution: the most recent recipient row for this contact whose message went out
  // within the last 72 hours is marked REPLIED.
  async markReplied(organizationId: string, contactId: string, occurredAt: Date): Promise<void> {
    const cutoff = new Date(occurredAt.getTime() - REPLY_ATTRIBUTION_WINDOW_MS);
    const recipient = await this.findRecentRecipient(organizationId, contactId, cutoff, {
      repliedAt: null,
    });
    if (!recipient) {
      return;
    }
    await this.prisma.campaignRecipient.update({
      where: { id: recipient.id },
      data: { status: 'REPLIED', repliedAt: occurredAt },
    });
    this.events.publish(EVENTS.CAMPAIGN_RECIPIENT_UPDATED, organizationId, {
      campaignId: recipient.campaignId,
      contactId,
      recipientId: recipient.id,
      status: 'REPLIED',
    });
  }

  // Reply based revenue attribution uses last touch: the order is credited to the most recent
  // campaign that reached the contact within 7 days, unless a tracked click claims it first.
  // Order ids are kept in the stats JSON so a replayed event never counts twice. The update is a
  // single atomic jsonb merge.
  async attributeOrder(
    organizationId: string,
    order: {
      contactId: string;
      orderId: string;
      amount: number;
      currency?: string;
      orderAt?: Date;
    },
  ): Promise<string | null> {
    if (!Number.isFinite(order.amount)) {
      return null;
    }
    const orderAt = order.orderAt ?? new Date();
    if (await this.queries.hasAttributableClick(organizationId, order.contactId, orderAt)) {
      this.logger.debug(`Order ${order.orderId} left to click attribution`);
      return null;
    }
    const cutoff = new Date(orderAt.getTime() - REVENUE_ATTRIBUTION_WINDOW_MS);
    const recipient = await this.findRecentRecipient(organizationId, order.contactId, cutoff);
    if (!recipient) {
      return null;
    }
    const updated = await this.prisma.$executeRaw`
      UPDATE campaigns SET stats = COALESCE(stats, '{}'::jsonb) || jsonb_build_object(
        'attributedRevenue', COALESCE((stats->>'attributedRevenue')::numeric, 0) + ${order.amount}::numeric,
        'attributedOrders', COALESCE((stats->>'attributedOrders')::int, 0) + 1,
        'attributedOrderIds', COALESCE(stats->'attributedOrderIds', '[]'::jsonb) || to_jsonb(${order.orderId}::text),
        'attributionCurrency', COALESCE(stats->>'attributionCurrency', ${order.currency ?? null}::text)
      )
      WHERE id = ${recipient.campaignId}::uuid AND "organizationId" = ${organizationId}::uuid
        AND NOT (COALESCE(stats->'attributedOrderIds', '[]'::jsonb) ? ${order.orderId}::text)`;
    if (updated === 0) {
      this.logger.debug(
        `Order ${order.orderId} already attributed to campaign ${recipient.campaignId}`,
      );
      return null;
    }
    return recipient.campaignId;
  }

  private findRecentRecipient(
    organizationId: string,
    contactId: string,
    cutoff: Date,
    extra: Prisma.CampaignRecipientWhereInput = {},
  ) {
    return this.prisma.campaignRecipient.findFirst({
      where: {
        contactId,
        status: { in: RECEIVED_STATUSES },
        campaign: { organizationId },
        OR: [{ sentAt: { gte: cutoff } }, { sentAt: null, queuedAt: { gte: cutoff } }],
        ...extra,
      },
      orderBy: [{ sentAt: { sort: 'desc', nulls: 'last' } }, { queuedAt: 'desc' }],
      select: { id: true, campaignId: true },
    });
  }
}
