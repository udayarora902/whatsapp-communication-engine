'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api/client';

export interface Utm {
  source?: string;
  medium?: string;
  campaign?: string;
}

export interface EntryLink {
  id: string;
  name: string;
  slug: string;
  channelId: string;
  prefilledText: string | null;
  tagNames: string[];
  utm: Utm;
  clickCount: number;
  conversationCount: number;
  isActive: boolean;
  shortUrl: string;
  createdAt: string;
}

export interface WidgetSettings {
  position: 'left' | 'right';
  brandColor: string;
  greetingText: string;
  prefilledText: string;
  ctaLabel: string;
  showOnMobile: boolean;
  showOnDesktop: boolean;
  delaySeconds: number;
  optInForm: { enabled: boolean; fields: Array<'name' | 'email'>; consentText: string };
  tagNames: string[];
}

export interface Widget {
  id: string;
  name: string;
  channelId: string;
  publicKey: string;
  allowedOrigins: string[];
  settings: WidgetSettings;
  isActive: boolean;
  scriptUrl: string;
  createdAt: string;
}

export interface GrowthSummary {
  range: { from: string; to: string };
  totals: { clicks: number; conversationsStarted: number; conversionRate: number; widgetOptIns: number; newContacts: number };
  entryLinks: Array<{ id: string; name: string; slug: string; isActive: boolean; clicks: number; conversationsStarted: number; conversionRate: number; lifetimeClicks: number; lifetimeConversations: number }>;
  widgets: Array<{ id: string; name: string; isActive: boolean; optIns: number }>;
  newContactsBySource: Record<string, number>;
}

export interface TrackedLink {
  id: string;
  code: string;
  targetUrl: string;
  campaignId: string | null;
  variantKey: string | null;
  clickCount: number;
  lastClickedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  shortUrl: string;
}

export interface LinkSummary {
  totalClicks: number;
  uniqueClicks: number;
  botClicks: number;
  topLinks: Array<{ targetUrl: string; links: number; totalClicks: number; uniqueClicks: number }>;
}

// Create, update and delete for a growth resource; every change refreshes the list and the summary.
export function useGrowthMutation<TBody, TResult = unknown>(resource: 'links' | 'widgets', method: 'POST' | 'PATCH' | 'DELETE', id?: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: TBody) =>
      apiFetch<TResult>(`/growth/${resource}${id ? `/${id}` : ''}`, { method, json: method === 'DELETE' ? undefined : body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['growth'] }),
  });
}
