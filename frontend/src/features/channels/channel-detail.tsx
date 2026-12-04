'use client';

import Link from 'next/link';
import { toast } from 'sonner';
import { BoxedListing } from '@/components/ui/boxed-listing';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/ui/page-header';
import { ErrorState, Skeleton } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { useAuth } from '@/lib/auth/auth-context';
import { formatDateTime } from '@/lib/utils';
import { channelNumber, channelQuality, PROVIDER_LABEL, useChannel, useChannelAction } from './api';
import { ChannelSettingsForm, RotateCredentialsForm } from './channel-settings';
import { QualityBadge } from './channel-list';
import { EVOLUTION_RISK, EvolutionQrView } from './connect/evolution';
import { FormError, NoAccess, RuledFigures, Section } from './shared';

function healthMessage(details: Record<string, unknown> | null): string | null {
  if (!details) return null;
  const msg = details.error ?? details.message ?? details.reason;
  return typeof msg === 'string' ? msg : null;
}

export function ChannelDetail({ id }: { id: string }) {
  const { can } = useAuth();
  const channel = useChannel(id);
  const check = useChannelAction(id, '/health-check');
  const sync = useChannelAction(id, '/sync-phone-numbers');
  const subscribe = useChannelAction(id, '/subscribe-webhooks');
  const manage = can('channels:manage');

  if (!can('channels:read')) return <NoAccess what="channels" />;
  if (channel.isPending) {
    return (
      <div className="grid gap-3 p-6">
        <Skeleton className="h-7 w-64" />
        <Skeleton className="h-48 w-full max-w-xl" />
      </div>
    );
  }
  if (channel.isError) return <ErrorState error={channel.error} onRetry={() => channel.refetch()} />;
  const c = channel.data;
  const isMeta = c.provider === 'META_CLOUD';
  const down = c.status === 'DISCONNECTED' || c.status === 'ERROR';
  const account = c.whatsappAccount;
  const run = (m: typeof check, label: string) => m.mutate(undefined, { onSuccess: () => toast.success(label) });

  return (
    <div className="grid gap-6 pb-10">
      <PageHeader
        title={c.name}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge status={c.status} />
            <span className="tabular-nums">{channelNumber(c)}</span>
            <span>{PROVIDER_LABEL[c.provider]}</span>
          </span>
        }
        actions={<Link href="/settings/channels" className="text-sm text-spot underline">All channels</Link>}
      />
      <div className="grid max-w-4xl gap-8 px-6">
        {down ? (
          <BoxedListing heading={c.status === 'ERROR' ? 'Number has an error' : 'Number disconnected'}>
            {healthMessage(c.healthDetails) ?? 'This number cannot send or receive messages.'}{' '}
            {isMeta ? 'Run a health check; if the token expired, replace it below.' : 'Run a health check to retry the connection.'}
          </BoxedListing>
        ) : null}
        {c.provider === 'EVOLUTION' ? <p className="max-w-[65ch] border-l-2 border-warning pl-3 text-sm">{EVOLUTION_RISK}</p> : null}

        <Section
          title="Health"
          actions={
            manage ? (
              <>
                <Button size="sm" onClick={() => run(check, 'Health check finished')} loading={check.isPending}>Run health check</Button>
                {isMeta ? <Button size="sm" onClick={() => run(sync, 'Phone numbers synced')} loading={sync.isPending}>Sync phone numbers</Button> : null}
                {isMeta ? <Button size="sm" onClick={() => run(subscribe, 'Webhooks subscribed')} loading={subscribe.isPending}>Subscribe webhooks</Button> : null}
              </>
            ) : null
          }
        >
          <FormError error={check.error ?? sync.error ?? subscribe.error} />
          <div className="grid gap-x-8 sm:grid-cols-2">
            <RuledFigures
              rows={[
                ['Status', c.status.toLowerCase()],
                ['Last checked', c.lastHealthAt ? formatDateTime(c.lastHealthAt) : 'Never'],
                ['Webhooks', account?.webhookSubscribed ? 'Subscribed' : 'Not subscribed'],
              ]}
            />
            <RuledFigures
              rows={[
                ['Messaging tier', account?.messagingTier ?? 'Unknown'],
                ['Account review', account?.accountReviewStatus?.toLowerCase() ?? 'Unknown'],
                ['WABA id', account?.wabaId ?? c.externalId ?? 'None'],
              ]}
            />
          </div>
          <p className="flex items-center gap-2 text-sm text-ink-soft">Quality rating <QualityBadge rating={channelQuality(c)} /></p>
        </Section>

        {account && account.phoneNumbers.length > 0 ? (
          <Section title="Phone numbers">
            <Table>
              <THead>
                <tr><Th>Number</Th><Th className="hidden sm:table-cell">Verified name</Th><Th>Quality</Th><Th className="hidden sm:table-cell">Limit tier</Th></tr>
              </THead>
              <TBody>
                {account.phoneNumbers.map((n) => (
                  <Tr key={n.id}>
                    <Td className="tabular-nums">{n.displayPhoneNumber}{n.isDefault ? <span className="ml-2 text-2xs text-ink-muted">default</span> : null}</Td>
                    <Td className="hidden sm:table-cell">{n.verifiedName ?? ''}</Td>
                    <Td><QualityBadge rating={n.qualityRating} /></Td>
                    <Td className="hidden tabular-nums sm:table-cell">{n.messagingLimitTier ?? ''}</Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          </Section>
        ) : null}

        {c.provider === 'EVOLUTION' && c.status !== 'CONNECTED' && c.status !== 'DISCONNECTED' && manage ? (
          <Section title="Pair the phone">
            <EvolutionQrView channelId={c.id} />
          </Section>
        ) : null}

        <Section title="Settings">
          <ChannelSettingsForm key={c.id} channel={c} disabled={!manage} />
        </Section>

        {isMeta && manage ? (
          <Section title="Access token">
            <RotateCredentialsForm channel={c} />
          </Section>
        ) : null}
      </div>
    </div>
  );
}
