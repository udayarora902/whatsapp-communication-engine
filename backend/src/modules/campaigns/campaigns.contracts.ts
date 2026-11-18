import { CampaignRecipientStatus } from '@prisma/client';
import { VariantMetrics } from './ab/campaign-ab-winner';

// Audience definition stored in Campaign.audience. Any combination is passed through to SegmentsService.
export interface CampaignAudience {
  segmentId?: string;
  contactIds?: string[];
  tagIds?: string[];
  rules?: unknown;
}

// Aggregated counters stored in Campaign.stats. Counters are recomputed from campaign_recipients,
// attribution fields are incremented by listeners and preserved across recomputes.
export interface CampaignStats {
  pending: number;
  queued: number;
  sent: number;
  delivered: number;
  read: number;
  replied: number;
  failed: number;
  skipped: number;
  deliveryRate: number;
  readRate: number;
  replyRate: number;
  // Total non bot clicks on tracked links of the campaign.
  clicked: number;
  // Recipients that clicked at least once (campaign_recipients.clickedAt).
  uniqueClicks: number;
  converted: number;
  revenueMinor: number;
  clickRate: number;
  conversionRate: number;
  // Present on A/B campaigns: metrics per variant and recipients still held back for the winner.
  variants?: Record<string, VariantMetrics>;
  holdoutPending?: number;
  attributedRevenue?: number;
  attributedOrders?: number;
  attributedOrderIds?: string[];
  attributionCurrency?: string;
  updatedAt?: string;
}

export interface OrchestrationJobData {
  organizationId: string;
  campaignId: string;
}

export interface BatchJobData {
  organizationId: string;
  campaignId: string;
  batchNumber: number;
  // Number of times this batch was re-enqueued because the campaign was paused or still queuing.
  requeueCount?: number;
  // Set on A/B holdout batches sent with the winner so their job ids never collide with the test
  // cohort jobs of the same batch number.
  phase?: 'winner';
}

export type RecipientStatusCounts = Partial<Record<CampaignRecipientStatus, number>>;

// BullMQ only accepts custom ids without colons or with exactly three colon separated segments,
// so sub parts of the batch id are joined with dashes.
export function orchestrationJobId(campaignId: string): string {
  return `campaign:${campaignId}:orchestrate`;
}

export function batchJobId(campaignId: string, batchNumber: number, suffix?: string): string {
  const tail = suffix ? `batch-${batchNumber}-${suffix}` : `batch-${batchNumber}`;
  return `campaign:${campaignId}:${tail}`;
}

export const REPLY_ATTRIBUTION_WINDOW_MS = 72 * 60 * 60 * 1000;
export const REVENUE_ATTRIBUTION_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
export const PAUSED_BATCH_RETRY_DELAY_MS = 30_000;
export const STALE_PENDING_RECIPIENT_MS = 10 * 60 * 1000;
export const AUDIENCE_ESTIMATE_CAP = 10_000;
