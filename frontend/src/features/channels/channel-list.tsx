'use client';

import Link from 'next/link';
import { BoxedListing } from '@/components/ui/boxed-listing';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { EmptyState, ErrorState, SkeletonRows } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { useAuth } from '@/lib/auth/auth-context';
import { formatRelative } from '@/lib/utils';
import { channelNumber, channelQuality, PROVIDER_LABEL, useChannels, type Channel } from './api';
import { NoAccess } from './shared';

const QUALITY_TONE: Record<string, 'success' | 'warning' | 'critical'> = { GREEN: 'success', YELLOW: 'warning', RED: 'critical' };

export function QualityBadge({ rating }: { rating: string | null }) {
  if (!rating) return <span className="text-ink-muted">Not rated</span>;
  const key = rating.toUpperCase();
  return <Badge tone={QUALITY_TONE[key] ?? 'neutral'}>{key === 'GREEN' ? 'high' : key === 'YELLOW' ? 'medium' : key === 'RED' ? 'low' : key.toLowerCase()}</Badge>;
}

function isDown(c: Channel) {
  return c.status === 'DISCONNECTED' || c.status === 'ERROR';
}

export function ChannelList() {
  const { can } = useAuth();
  const channels = useChannels(can('channels:read'));
  if (!can('channels:read')) return <NoAccess what="channels" />;
  if (channels.isPending) return <SkeletonRows rows={4} />;
  if (channels.isError) return <ErrorState error={channels.error} onRetry={() => channels.refetch()} />;
  const all = channels.data;
  if (all.length === 0) {
    return (
      <EmptyState
        title="No WhatsApp number connected"
        body="Connect a WhatsApp Business number to send campaigns, reply in the inbox and run automations."
        action={can('channels:manage') ? <Link href="/settings/channels/connect" className={buttonVariants({ variant: 'primary' })}>Connect WhatsApp</Link> : undefined}
      />
    );
  }
  const down = all.filter(isDown);
  return (
    <div className="grid gap-4">
      {down.length > 0 ? (
        <div className="grid gap-2 md:grid-cols-2">
          {down.map((c) => (
            <BoxedListing
              key={c.id}
              heading={c.status === 'ERROR' ? 'Number has an error' : 'Number disconnected'}
              action={<Link href={`/settings/channels/${c.id}`} className="text-sm font-medium text-critical underline">Reconnect</Link>}
            >
              {c.name} {channelNumber(c) ? `(${channelNumber(c)}) ` : ''}cannot send or receive messages until it is reconnected.
            </BoxedListing>
          ))}
        </div>
      ) : null}
      <Table>
        <THead>
          <tr>
            <Th>Channel</Th>
            <Th className="hidden md:table-cell">Provider</Th>
            <Th>Status</Th>
            <Th>Quality</Th>
            <Th className="hidden text-right sm:table-cell">Last checked</Th>
          </tr>
        </THead>
        <TBody>
          {all.map((c) => (
            <Tr key={c.id}>
              <Td>
                <Link href={`/settings/channels/${c.id}`} className="hover:underline">
                  <span className="run-in">{c.name}</span>
                  <span className="ml-2 tabular-nums text-ink-soft">{channelNumber(c)}</span>
                </Link>
              </Td>
              <Td className="hidden text-ink-soft md:table-cell">{PROVIDER_LABEL[c.provider] ?? c.provider}</Td>
              <Td><StatusBadge status={c.status} /></Td>
              <Td><QualityBadge rating={channelQuality(c)} /></Td>
              <Td className="hidden text-right tabular-nums text-ink-soft sm:table-cell">{c.lastHealthAt ? formatRelative(c.lastHealthAt) : 'Never'}</Td>
            </Tr>
          ))}
        </TBody>
      </Table>
    </div>
  );
}
