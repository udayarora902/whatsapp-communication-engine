'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import type { AnalyticsRange } from './use-range';

export interface Overview {
  contacts: { total: number; new: number; active: number; optedOut: number };
  conversations: { total: number; open: number; resolved: number; medianFirstResponseSeconds: number | null; medianResolutionSeconds: number | null };
  messages: { inbound: number; outbound: number; deliveryRate: number; readRate: number; failedRate: number };
  campaigns: { count: number; sent: number; replyRate: number; totalClicks: number; uniqueClicks: number; conversions: number; attributedRevenueMinor: number; revenuePerMessage: number };
  ai: { runs: number; completed: number; escalated: number; failed: number; resolutionRate: number; tokens: number; costMicros: string };
  automations: { executions: number; completed: number; failed: number; byWorkflow: Array<{ workflowId: string; name: string; executions: number }> };
  revenue: { ordersFromIntegrations: number; amountByCurrency: Record<string, number> };
}

export interface CampaignRow {
  id: string;
  name: string;
  status: string;
  sent: number;
  delivered: number;
  read: number;
  replied: number;
  uniqueClicks: number;
  clickThroughRate: number;
  conversions: number;
  conversionRate: number;
  attributedRevenueMinor: number;
}

export interface Funnel {
  sent: number;
  delivered: number;
  read: number;
  clicked: number;
  converted: number;
  attributedRevenueMinor: number;
}

export interface AgentRow {
  userId: string;
  name: string;
  assigned: number;
  resolved: number;
  avgFirstResponseSeconds: number | null;
}

export interface Bucket {
  bucket: string;
  inbound: number;
  outbound: number;
}

export interface AdSource {
  sourceId: string;
  sourceType: string | null;
  headline: string | null;
  sourceUrl: string | null;
  conversations: number;
  conversions: number;
  revenue: Array<{ currency: string | null; revenueMinor: number }>;
}

// Every report shares the range in its key, so changing dates refetches all sections together
// while the previous figures stay on screen.
function useReport<T>(name: string, path: string, range: AnalyticsRange, opts: { channel?: boolean; enabled?: boolean } = {}) {
  const { can } = useAuth();
  const params = new URLSearchParams({ from: range.fromIso, to: range.toIso });
  if (opts.channel !== false && range.channelId) params.set('channelId', range.channelId);
  return useQuery({
    queryKey: ['analytics', name, params.toString()],
    queryFn: () => apiFetch<T>(`${path}?${params}`),
    placeholderData: keepPreviousData,
    enabled: can('analytics:read') && opts.enabled !== false,
  });
}

export const useOverview = (r: AnalyticsRange) => useReport<Overview>('overview', '/analytics/overview', r);
export const useCampaignReport = (r: AnalyticsRange) => useReport<CampaignRow[]>('campaigns', '/analytics/campaigns', r);
export const useFunnel = (r: AnalyticsRange) => useReport<Funnel>('funnel', '/analytics/funnel', r);
export const useAgentReport = (r: AnalyticsRange) => useReport<AgentRow[]>('agents', '/analytics/agents', r);
export const useTimeseries = (r: AnalyticsRange) => useReport<{ interval: string; buckets: Bucket[] }>('timeseries', '/analytics/messages/timeseries', r);
export function useAdReferrals(r: AnalyticsRange) {
  const { can } = useAuth();
  return useReport<{ sources: AdSource[] }>('ad-referrals', '/messages/ad-referrals/summary', r, { channel: false, enabled: can('messages:read') });
}
