'use client';

import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { BoxedListing } from '@/components/ui/boxed-listing';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ErrorState, SkeletonRows } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { apiFetch } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { formatRelative } from '@/lib/utils';
import { NoAccess, Section } from '../shared';
import { ConnectSheet } from './connect-sheet';
import { PROVIDERS, providerLabel, type ProviderId } from './providers';
import { OAuthResultNotice } from './oauth-result-notice';

export interface Integration {
  id: string;
  provider: string;
  name: string;
  status: 'PENDING' | 'CONNECTED' | 'ERROR' | 'DISCONNECTED';
  authType: string;
  externalAccountId: string | null;
  config: Record<string, unknown>;
  lastHealthAt: string | null;
  lastSyncAt: string | null;
  healthDetails: { healthy?: boolean; error?: string } & Record<string, unknown> | null;
  webhookUrl: string | null;
  createdAt: string;
}

interface ProviderInfo {
  provider: string;
  authType: string;
  supportedAuthTypes: string[];
  supportsWebhooks: boolean;
}

export function IntegrationList() {
  const { can } = useAuth();
  const [connecting, setConnecting] = useState<ProviderId | null>(null);
  const enabled = can('integrations:read');
  const providers = useQuery({ queryKey: ['integrations', 'providers'], queryFn: () => apiFetch<ProviderInfo[]>('/integrations/providers'), staleTime: Infinity, enabled });
  const list = useQuery({ queryKey: ['integrations'], queryFn: () => apiFetch<Integration[]>('/integrations'), enabled });
  if (!enabled) return <NoAccess what="integrations" />;
  const manage = can('integrations:manage');
  const failing = (list.data ?? []).filter((i) => i.status === 'ERROR');

  return (
    <div className="grid max-w-5xl gap-8 px-6">
      <OAuthResultNotice />
      {failing.map((i) => (
        <BoxedListing key={i.id} heading="Integration failing" action={<Link href={`/settings/integrations/${i.id}`} className="text-sm font-medium text-critical underline">Fix</Link>}>
          {i.name} stopped responding{i.healthDetails?.error ? `: ${i.healthDetails.error}` : ''}. Store events may be missed until it is fixed.
        </BoxedListing>
      ))}
      <Section title="Connected">
        {list.isPending ? <SkeletonRows rows={3} /> : list.isError ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : list.data.length === 0 ? (
          <p className="text-sm text-ink-soft">Nothing connected yet. Start with your store below so orders and carts can trigger messages.</p>
        ) : (
          <Table>
            <THead><tr><Th>Connection</Th><Th className="hidden sm:table-cell">Provider</Th><Th>Status</Th><Th className="hidden text-right md:table-cell">Last checked</Th></tr></THead>
            <TBody>
              {list.data.map((i) => (
                <Tr key={i.id}>
                  <Td><Link href={`/settings/integrations/${i.id}`} className="run-in hover:underline">{i.name}</Link>{i.externalAccountId ? <span className="ml-2 text-2xs text-ink-muted">{i.externalAccountId}</span> : null}</Td>
                  <Td className="hidden text-ink-soft sm:table-cell">{providerLabel(i.provider)}</Td>
                  <Td><StatusBadge status={i.status} /></Td>
                  <Td className="hidden text-right tabular-nums text-ink-soft md:table-cell">{i.lastHealthAt ? formatRelative(i.lastHealthAt) : 'Never'}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        )}
      </Section>
      <Section title="Available">
        {providers.isPending ? <SkeletonRows rows={4} /> : providers.isError ? <ErrorState error={providers.error} onRetry={() => providers.refetch()} /> : (
          <Table>
            <THead><tr><Th>Provider</Th><Th className="hidden md:table-cell">Used for</Th><Th className="hidden sm:table-cell">Sign in</Th><Th className="w-28"><span className="sr-only">Action</span></Th></tr></THead>
            <TBody>
              {providers.data.map((p) => {
                const meta = PROVIDERS[p.provider as ProviderId];
                const count = (list.data ?? []).filter((i) => i.provider === p.provider && i.status !== 'DISCONNECTED').length;
                return (
                  <Tr key={p.provider}>
                    <Td>
                      <span className="run-in">{providerLabel(p.provider)}</span>
                      {count > 0 ? <span className="ml-2 text-2xs text-ink-muted">{count} connected</span> : null}
                      <p className="text-2xs text-ink-soft md:hidden">{meta?.purpose}</p>
                    </Td>
                    <Td className="hidden max-w-md text-ink-soft md:table-cell">{meta?.purpose}</Td>
                    <Td className="hidden text-ink-soft sm:table-cell">{meta?.oauth ? 'OAuth' : p.authType.replace('_', ' ')}</Td>
                    <Td className="text-right">
                      {manage && meta ? <Button size="sm" onClick={() => setConnecting(p.provider as ProviderId)} aria-label={`Connect ${meta.label}`}>Connect</Button> : null}
                    </Td>
                  </Tr>
                );
              })}
            </TBody>
          </Table>
        )}
      </Section>
      <ConnectSheet provider={connecting} onClose={() => setConnecting(null)} />
    </div>
  );
}
