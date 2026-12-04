'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api/client';

export type ChannelStatus = 'PENDING' | 'CONNECTED' | 'DISCONNECTED' | 'ERROR' | 'RESTRICTED';
export type ProviderKind = 'META_CLOUD' | 'EVOLUTION' | 'MOCK';

export interface PhoneNumber {
  id: string;
  phoneNumberId: string;
  displayPhoneNumber: string;
  verifiedName: string | null;
  qualityRating: string | null;
  messagingLimitTier: string | null;
  status: string | null;
  isDefault: boolean;
}

export interface Channel {
  id: string;
  name: string;
  type: string;
  provider: ProviderKind;
  status: ChannelStatus;
  externalId: string | null;
  capabilities: Record<string, unknown>;
  settings: { throttlePerSecond?: number; displayPhoneNumber?: string } & Record<string, unknown>;
  lastHealthAt: string | null;
  healthDetails: Record<string, unknown> | null;
  createdAt: string;
  whatsappAccount: {
    wabaId: string | null;
    qualityRating: string | null;
    messagingTier: string | null;
    accountReviewStatus: string | null;
    webhookSubscribed: boolean;
    phoneNumbers: PhoneNumber[];
  } | null;
}

export interface EvolutionQr {
  channelId: string;
  status: ChannelStatus;
  base64: string | null;
  pairingCode: string | null;
  code: string | null;
  unofficial: true;
}

export interface SignupConfig {
  appId: string | null;
  configId: string | null;
  graphApiVersion: string;
}

export const channelKeys = {
  all: ['channels'] as const,
  one: (id: string) => ['channels', id] as const,
};

export function useChannels(enabled = true) {
  return useQuery({ queryKey: channelKeys.all, queryFn: () => apiFetch<Channel[]>('/channels'), enabled });
}

export function useChannel(id: string) {
  return useQuery({ queryKey: channelKeys.one(id), queryFn: () => apiFetch<Channel>(`/channels/${id}`) });
}

export function channelNumber(channel: Channel): string {
  const numbers = channel.whatsappAccount?.phoneNumbers ?? [];
  const preferred = numbers.find((n) => n.isDefault) ?? numbers[0];
  return preferred?.displayPhoneNumber ?? channel.settings.displayPhoneNumber ?? '';
}

export function channelQuality(channel: Channel): string | null {
  const numbers = channel.whatsappAccount?.phoneNumbers ?? [];
  return (numbers.find((n) => n.isDefault) ?? numbers[0])?.qualityRating ?? channel.whatsappAccount?.qualityRating ?? null;
}

export const PROVIDER_LABEL: Record<ProviderKind, string> = {
  META_CLOUD: 'WhatsApp Cloud API',
  EVOLUTION: 'Evolution (unofficial)',
  MOCK: 'Mock (development)',
};

// Every channel mutation returns the fresh channel, so it is written straight into the cache.
export function useChannelAction<TBody = void>(id: string, path: string, method: 'POST' | 'PATCH' = 'POST') {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: TBody) => apiFetch<Channel>(`/channels/${id}${path}`, { method, json: body ?? undefined }),
    onSuccess: (channel) => {
      qc.setQueryData(channelKeys.one(id), channel);
      void qc.invalidateQueries({ queryKey: channelKeys.all, exact: true });
    },
  });
}

export function useCreateChannel<TBody>(path: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: TBody) => apiFetch<Channel & { qr?: EvolutionQr }>(`/channels${path}`, { method: 'POST', json: body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: channelKeys.all }),
  });
}
