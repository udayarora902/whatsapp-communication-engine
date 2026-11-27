'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { BoxedListing } from '@/components/ui/boxed-listing';
import { apiFetch } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { formatNumber } from '@/lib/utils';

interface InboxMetrics {
  unassigned: number;
  breached: number;
  resolutionBreached: number;
}

interface ChannelView {
  id: string;
  name: string;
  status: string;
}

interface CampaignList {
  items: Array<{ id: string; name: string; status: string }>;
  total: number;
}

// Collects only what needs a person now; when nothing does, the section renders nothing at all.
export function AttentionBoard() {
  const { can } = useAuth();
  const inbox = useQuery({
    queryKey: ['inbox', 'metrics'],
    queryFn: () => apiFetch<InboxMetrics>('/inbox/metrics'),
    enabled: can('inbox:read'),
    refetchInterval: 60_000,
  });
  const channels = useQuery({
    queryKey: ['channels'],
    queryFn: () => apiFetch<ChannelView[]>('/channels'),
    enabled: can('channels:read'),
  });
  const failed = useQuery({
    queryKey: ['campaigns', { status: 'FAILED' }],
    queryFn: () => apiFetch<CampaignList>('/campaigns?status=FAILED&pageSize=5'),
    enabled: can('campaigns:read'),
  });

  const down = (channels.data ?? []).filter((c) => c.status === 'DISCONNECTED' || c.status === 'ERROR');
  const breached = (inbox.data?.breached ?? 0) + (inbox.data?.resolutionBreached ?? 0);
  const items = [];

  if (breached > 0) {
    items.push(
      <BoxedListing key="sla" heading="Replies overdue" action={<Link href="/inbox?filter=breached" className="text-sm font-medium text-critical underline">Open inbox</Link>}>
        {formatNumber(breached)} {breached === 1 ? 'conversation has' : 'conversations have'} missed the response target.
      </BoxedListing>,
    );
  }
  for (const channel of down) {
    items.push(
      <BoxedListing key={channel.id} heading="Number disconnected" action={<Link href={`/settings/channels/${channel.id}`} className="text-sm font-medium text-critical underline">Reconnect</Link>}>
        {channel.name} cannot send or receive messages until it is reconnected.
      </BoxedListing>,
    );
  }
  if ((failed.data?.total ?? 0) > 0) {
    items.push(
      <BoxedListing key="failed" tone="warning" heading="Campaign failed" action={<Link href="/campaigns?status=FAILED" className="text-sm font-medium underline">Review</Link>}>
        {failed.data?.items.map((c) => c.name).join(', ')}
      </BoxedListing>,
    );
  }
  if (items.length === 0) return null;
  return (
    <section aria-label="Needs attention" className="grid gap-2 md:grid-cols-2">
      {items}
    </section>
  );
}
