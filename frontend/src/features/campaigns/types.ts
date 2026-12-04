// Narrow views of the campaigns API (responses are untyped in the generated schema).

export type CampaignStatus =
  | 'DRAFT'
  | 'PENDING_APPROVAL'
  | 'SCHEDULED'
  | 'QUEUING'
  | 'RUNNING'
  | 'PAUSED'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'FAILED';

export const CAMPAIGN_STATUSES: CampaignStatus[] = ['DRAFT', 'PENDING_APPROVAL', 'SCHEDULED', 'QUEUING', 'RUNNING', 'PAUSED', 'COMPLETED', 'CANCELLED', 'FAILED'];
export const EDITABLE: CampaignStatus[] = ['DRAFT', 'PENDING_APPROVAL', 'SCHEDULED'];
export const STARTABLE: CampaignStatus[] = ['DRAFT', 'SCHEDULED'];
export const LIVE: CampaignStatus[] = ['QUEUING', 'RUNNING'];
export const CANCELLABLE: CampaignStatus[] = ['DRAFT', 'PENDING_APPROVAL', 'SCHEDULED', 'QUEUING', 'RUNNING', 'PAUSED'];
export const NOT_SENT: CampaignStatus[] = ['DRAFT', 'PENDING_APPROVAL', 'SCHEDULED', 'QUEUING'];

export interface CampaignStats {
  pending?: number;
  queued?: number;
  sent?: number;
  delivered?: number;
  read?: number;
  replied?: number;
  failed?: number;
  skipped?: number;
  deliveryRate?: number;
  readRate?: number;
  replyRate?: number;
  clicked?: number;
  uniqueClicks?: number;
  converted?: number;
  revenueMinor?: number;
  clickRate?: number;
  conversionRate?: number;
  attributedRevenue?: number;
  attributedOrders?: number;
  holdoutPending?: number;
  updatedAt?: string;
}

export interface ChannelSummary {
  id: string;
  name: string;
  provider: string;
  status: string;
}

export interface TemplateVariable {
  component: 'header' | 'body' | 'button' | 'card_body' | 'card_button';
  name: string;
  index?: number;
  card?: number;
}

export interface TemplateComponent {
  type: string;
  format?: string;
  text?: string;
  buttons?: Array<{ type: string; text?: string; url?: string }>;
}

export interface Template {
  id: string;
  channelId: string;
  name: string;
  language: string;
  category: string;
  status: string;
  components: TemplateComponent[];
  variables: TemplateVariable[];
}

export interface Audience {
  segmentId?: string;
  tagIds?: string[];
  contactIds?: string[];
  rules?: unknown;
}

export interface AbConfig {
  enabled: boolean;
  testAudiencePercent?: number;
  winnerMetric?: string;
  decideAfterMinutes?: number;
  autoSendWinner?: boolean;
}

export interface CampaignVariant {
  key: string;
  name: string;
  templateId: string | null;
  variableMapping: Record<string, string>;
  weight: number;
  isWinner: boolean;
}

export interface Campaign {
  id: string;
  name: string;
  description: string | null;
  status: CampaignStatus;
  channelId: string;
  channel?: ChannelSummary;
  templateId: string | null;
  template?: { id: string; name: string; language: string; status: string; category: string } | null;
  segmentId: string | null;
  audience: Audience;
  variableMapping: Record<string, string>;
  mediaKey: string | null;
  scheduledAt: string | null;
  timezone: string | null;
  throttlePerSecond: number;
  requiresApproval: boolean;
  approvedAt: string | null;
  abTest: AbConfig | null;
  trackLinks: boolean;
  sourceCampaignId: string | null;
  startedAt: string | null;
  completedAt: string | null;
  totalRecipients: number;
  stats: CampaignStats;
  createdById: string | null;
  createdAt: string;
  campaignVariants?: CampaignVariant[];
}

export interface CampaignStatsResponse {
  campaignId: string;
  status: CampaignStatus;
  totalRecipients: number;
  stats: CampaignStats;
}

export interface Recipient {
  id: string;
  status: string;
  phoneE164: string;
  variantKey: string | null;
  errorMessage: string | null;
  skippedReason: string | null;
  sentAt: string | null;
  deliveredAt: string | null;
  readAt: string | null;
  clickedAt: string | null;
  contact: { id: string; fullName: string | null; firstName: string | null; phoneE164: string } | null;
}

export interface PreviewResponse {
  estimatedRecipients: number;
  capped: boolean;
  samples: Array<{ contactId: string; phoneE164: string; variables: Record<string, string>; body: string }>;
}

// Revenue shows the larger of click conversions and attributed orders so neither source is counted
// twice when both report the same order.
export function revenueMinor(stats: CampaignStats | undefined): number {
  if (!stats) return 0;
  return Math.max(stats.revenueMinor ?? 0, Math.round((stats.attributedRevenue ?? 0) * 100));
}
