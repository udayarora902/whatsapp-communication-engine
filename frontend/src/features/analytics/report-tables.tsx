'use client';

import Link from 'next/link';
import { StatusBadge } from '@/components/ui/badge';
import { ErrorState, SkeletonRows } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { Section } from '@/features/channels/shared';
import { useAuth } from '@/lib/auth/auth-context';
import { formatMoneyMinor, formatNumber, formatPercent } from '@/lib/utils';
import { useAdReferrals, useAgentReport, useCampaignReport, type AdSource } from './api';
import type { AnalyticsRange } from './use-range';

const num = 'text-right tabular-nums';

export function CampaignsTable({ range }: { range: AnalyticsRange }) {
  const q = useCampaignReport(range);
  return (
    <Section title="Campaigns">
      {q.isPending ? <SkeletonRows rows={3} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data.length === 0 ? (
        <p className="text-sm text-ink-soft">No campaigns ran in this period.</p>
      ) : (
        <Table>
          <THead>
            <tr>
              <Th>Campaign</Th><Th className={num}>Sent</Th><Th className={`hidden md:table-cell ${num}`}>Read</Th><Th className={num}>Clicks</Th>
              <Th className={`hidden sm:table-cell ${num}`}>Conversions</Th><Th className={num}>Revenue</Th>
            </tr>
          </THead>
          <TBody>
            {q.data.map((c) => (
              <Tr key={c.id}>
                <Td><Link href={`/campaigns/${c.id}`} className="run-in hover:underline">{c.name}</Link> <StatusBadge status={c.status} /></Td>
                <Td className={num}>{formatNumber(c.sent)}</Td>
                <Td className={`hidden md:table-cell ${num}`}>{formatNumber(c.read)}</Td>
                <Td className={num}>{formatNumber(c.uniqueClicks)}<span className="ml-1 text-2xs text-ink-muted">{formatPercent(c.clickThroughRate)}</span></Td>
                <Td className={`hidden sm:table-cell ${num}`}>{formatNumber(c.conversions)}</Td>
                <Td className={`${num} font-semibold`}>{formatMoneyMinor(c.attributedRevenueMinor)}</Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      )}
    </Section>
  );
}

export function AgentsTable({ range }: { range: AnalyticsRange }) {
  const q = useAgentReport(range);
  return (
    <Section title="Agents">
      {q.isPending ? <SkeletonRows rows={3} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data.length === 0 ? (
        <p className="text-sm text-ink-soft">No conversations were assigned to agents in this period.</p>
      ) : (
        <Table>
          <THead><tr><Th>Agent</Th><Th className={num}>Assigned</Th><Th className={num}>Resolved</Th><Th className={num}>First response</Th></tr></THead>
          <TBody>
            {q.data.map((a) => (
              <Tr key={a.userId}>
                <Td className="run-in">{a.name}</Td>
                <Td className={num}>{formatNumber(a.assigned)}</Td>
                <Td className={num}>{formatNumber(a.resolved)}</Td>
                <Td className={num}>{a.avgFirstResponseSeconds === null ? 'None' : a.avgFirstResponseSeconds < 60 ? `${a.avgFirstResponseSeconds} s` : `${Math.round(a.avgFirstResponseSeconds / 60)} min`}</Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      )}
    </Section>
  );
}

function revenueOf(s: AdSource): string {
  if (s.revenue.length === 0) return formatMoneyMinor(0);
  return s.revenue.map((r) => formatMoneyMinor(r.revenueMinor, r.currency ?? 'INR')).join(', ');
}

export function AdReferrals({ range }: { range: AnalyticsRange }) {
  const { can } = useAuth();
  const q = useAdReferrals(range);
  if (!can('messages:read')) return null;
  return (
    <Section title="Click to WhatsApp ads">
      {q.isPending ? <SkeletonRows rows={3} /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data.sources.length === 0 ? (
        <p className="text-sm text-ink-soft">No chats started from ads or posts in this period.</p>
      ) : (
        <Table>
          <THead><tr><Th>Ad or post</Th><Th className={num}>Chats</Th><Th className={num}>Conversions</Th><Th className={num}>Revenue</Th></tr></THead>
          <TBody>
            {q.data.sources.map((s) => (
              <Tr key={s.sourceId}>
                <Td className="max-w-sm">
                  <span className="font-medium">{s.headline ?? `${(s.sourceType ?? 'ad').toLowerCase()} ${s.sourceId}`}</span>
                  {s.sourceUrl && /^https?:\/\//.test(s.sourceUrl) ? <a href={s.sourceUrl} target="_blank" rel="noopener noreferrer" className="block truncate text-2xs text-spot underline">{s.sourceUrl}</a> : null}
                </Td>
                <Td className={num}>{formatNumber(s.conversations)}</Td>
                <Td className={num}>{formatNumber(s.conversions)}</Td>
                <Td className={`${num} font-semibold`}>{revenueOf(s)}</Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      )}
    </Section>
  );
}
