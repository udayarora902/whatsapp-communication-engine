'use client';

import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import type { Paginated } from '@/features/contacts/types';
import type { Campaign, ChannelSummary, Template } from './types';

export const campaignKeys = {
  all: ['campaigns'] as const,
  list: (query: string) => ['campaigns', 'list', query] as const,
  detail: (id: string) => ['campaigns', 'detail', id] as const,
  stats: (id: string) => ['campaigns', 'stats', id] as const,
  recipients: (id: string, query: string) => ['campaigns', 'recipients', id, query] as const,
  ab: (id: string) => ['campaigns', 'ab', id] as const,
  preview: (id: string) => ['campaigns', 'preview', id] as const,
};

export function useCampaign(id: string | undefined, opts: { poll?: boolean } = {}) {
  const { can } = useAuth();
  return useQuery({
    queryKey: campaignKeys.detail(id ?? ''),
    queryFn: () => apiFetch<Campaign>(`/campaigns/${id}`),
    enabled: !!id && can('campaigns:read'),
    // Live campaigns move on their own; the detail page follows them until they settle.
    refetchInterval: (q) => (opts.poll && q.state.data && ['QUEUING', 'RUNNING'].includes(q.state.data.status) ? 4000 : false),
  });
}

export function useChannels() {
  const { can } = useAuth();
  return useQuery({
    queryKey: ['channels'],
    queryFn: () => apiFetch<ChannelSummary[]>('/channels'),
    enabled: can('channels:read'),
    staleTime: 60_000,
  });
}

export function useApprovedTemplates(channelId: string | undefined) {
  const { can } = useAuth();
  return useQuery({
    queryKey: ['templates', 'approved', channelId],
    queryFn: () => apiFetch<Paginated<Template>>(`/templates?status=APPROVED&pageSize=200&channelId=${channelId}`),
    enabled: !!channelId && can('templates:read'),
    staleTime: 60_000,
  });
}

// Paths offered for template variables. They match buildCustomerContext on the server, plus the
// workspace's own contact attributes.
export const CUSTOMER_PATHS: Array<[string, string]> = [
  ['first_name', 'First name'],
  ['last_name', 'Last name'],
  ['full_name', 'Full name'],
  ['phone', 'Phone'],
  ['email', 'Email'],
  ['city', 'City'],
  ['country', 'Country'],
  ['external_id', 'External id'],
  ['last_order_id', 'Last order id'],
  ['order_count', 'Order count'],
  ['lifetime_value', 'Lifetime value'],
];
