import { CampaignRecipientStatus } from '@prisma/client';
import { CampaignStats, RecipientStatusCounts } from './campaigns.contracts';

// Ordering used to refuse downgrades when provider events arrive out of order. REPLIED sits on top
// because a reply proves delivery, while FAILED and SKIPPED are terminal and never overwritten.
const STATUS_RANK: Record<CampaignRecipientStatus, number> = {
  PENDING: 0,
  QUEUED: 1,
  SENT: 2,
  DELIVERED: 3,
  READ: 4,
  REPLIED: 5,
  FAILED: 9,
  SKIPPED: 9,
};

export function statusesBelow(target: CampaignRecipientStatus): CampaignRecipientStatus[] {
  const rank = STATUS_RANK[target];
  return (Object.keys(STATUS_RANK) as CampaignRecipientStatus[]).filter(
    (s) => STATUS_RANK[s] < rank && s !== 'FAILED' && s !== 'SKIPPED',
  );
}

function rate(numerator: number, denominator: number): number {
  if (denominator <= 0) {
    return 0;
  }
  return Math.round((numerator / denominator) * 10000) / 10000;
}

// Builds the counters block from grouped recipient counts. Delivery rate is measured against
// everything handed to the provider, read rate against deliveries and reply rate against sends,
// which mirrors how WhatsApp reports its own funnel.
export function computeStats(
  counts: RecipientStatusCounts,
  previous: Partial<CampaignStats> = {},
  now = new Date(),
): CampaignStats {
  const n = (s: CampaignRecipientStatus) => counts[s] ?? 0;
  const replied = n('REPLIED');
  const read = n('READ') + replied;
  const delivered = n('DELIVERED') + read;
  const sent = n('SENT') + delivered;
  const attempted = sent + n('FAILED') + n('QUEUED');
  return {
    pending: n('PENDING'),
    queued: n('QUEUED'),
    sent,
    delivered,
    read,
    replied,
    failed: n('FAILED'),
    skipped: n('SKIPPED'),
    deliveryRate: rate(delivered, attempted),
    readRate: rate(read, delivered),
    replyRate: rate(replied, sent),
    attributedRevenue: previous.attributedRevenue ?? 0,
    attributedOrders: previous.attributedOrders ?? 0,
    attributedOrderIds: previous.attributedOrderIds ?? [],
    attributionCurrency: previous.attributionCurrency,
    updatedAt: now.toISOString(),
  };
}

export function emptyStats(): CampaignStats {
  return computeStats({});
}

export function readStats(raw: unknown): Partial<CampaignStats> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Partial<CampaignStats>;
  }
  return {};
}
