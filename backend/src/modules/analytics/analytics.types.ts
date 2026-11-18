export type TimeseriesInterval = 'day' | 'hour';

export interface AnalyticsRange {
  from: Date;
  to: Date;
  channelId?: string;
}

export interface AgentRow {
  userId: string;
  name: string;
  assigned: number;
  resolved: number;
  avgFirstResponseSeconds: number | null;
}

export interface CampaignRow {
  id: string;
  name: string;
  status: string;
  createdAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
  totalRecipients: number;
  recipients: number;
  sent: number;
  delivered: number;
  read: number;
  replied: number;
  failed: number;
  replyRate: number;
  totalClicks: number;
  uniqueClicks: number;
  clickThroughRate: number;
  conversions: number;
  conversionRate: number;
  attributedRevenueMinor: number;
  attributedRevenue: number;
  attributionSource: 'click' | 'reply' | 'none';
  revenuePerMessage: number;
}

export interface CampaignTotals {
  count: number;
  sent: number;
  delivered: number;
  read: number;
  replied: number;
  replyRate: number;
  totalClicks: number;
  uniqueClicks: number;
  clickThroughRate: number;
  conversions: number;
  conversionRate: number;
  attributedRevenueMinor: number;
  attributedRevenue: number;
  revenuePerMessage: number;
}

export interface FunnelReport {
  campaignId: string | null;
  range: { from: string; to: string } | null;
  sent: number;
  delivered: number;
  read: number;
  clicked: number;
  converted: number;
  rates: {
    deliveryRate: number;
    readRate: number;
    clickThroughRate: number;
    conversionRate: number;
    clickToConversionRate: number;
  };
  attributedRevenueMinor: number;
}

export interface OverviewReport {
  range: { from: string; to: string; channelId: string | null };
  contacts: { total: number; new: number; active: number; optedOut: number };
  conversations: {
    total: number;
    open: number;
    resolved: number;
    byStatus: Record<string, number>;
    medianFirstResponseSeconds: number | null;
    medianResolutionSeconds: number | null;
  };
  messages: {
    inbound: number;
    outbound: number;
    byStatus: Record<string, number>;
    deliveryRate: number;
    readRate: number;
    failedRate: number;
  };
  campaigns: CampaignTotals;
  agents: AgentRow[];
  ai: {
    runs: number;
    completed: number;
    escalated: number;
    failed: number;
    resolutionRate: number;
    tokens: number;
    costMicros: string;
  };
  automations: {
    executions: number;
    completed: number;
    failed: number;
    byWorkflow: Array<{ workflowId: string; name: string; executions: number }>;
  };
  revenue: { ordersFromIntegrations: number; amountByCurrency: Record<string, number> };
}

export interface TimeseriesBucket {
  bucket: string;
  inbound: number;
  outbound: number;
}

export interface ScheduledReportsSettings {
  weekly: boolean;
  recipients: string[];
}
