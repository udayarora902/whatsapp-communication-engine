'use client';

import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Pagination } from '@/components/ui/pagination';
import { EmptyState, ErrorState, Skeleton, SkeletonRows } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { copyText, RuledFigures, Section, type Paginated } from '@/features/channels/shared';
import { apiFetch } from '@/lib/api/client';
import { formatDateTime, formatNumber, formatPercent, formatRelative } from '@/lib/utils';
import type { GrowthSummary as Summary, LinkSummary, TrackedLink } from './api';

const SOURCE_LABEL: Record<string, string> = { entry_link: 'Entry links', widget: 'Website widget', ctwa_ad: 'Click to WhatsApp ads', campaign: 'Campaigns', import: 'Imports', api: 'API' };

export function GrowthSummaryView({ from }: { from: string }) {
  const summary = useQuery({ queryKey: ['growth', 'summary', from], queryFn: () => apiFetch<Summary>(`/growth/summary?from=${encodeURIComponent(from)}`) });
  if (summary.isPending) return <Skeleton className="h-64 w-full" />;
  if (summary.isError) return <ErrorState error={summary.error} onRetry={() => summary.refetch()} />;
  const s = summary.data;
  const sources = Object.entries(s.newContactsBySource).sort((a, b) => b[1] - a[1]);
  return (
    <div className="grid gap-8">
      <div className="grid gap-x-10 gap-y-6 lg:grid-cols-2">
        <Section title="Totals">
          <RuledFigures
            rows={[
              ['Link clicks', formatNumber(s.totals.clicks)],
              ['Chats started from links', formatNumber(s.totals.conversationsStarted)],
              ['Click to chat rate', formatPercent(s.totals.conversionRate)],
              ['Widget opt ins', formatNumber(s.totals.widgetOptIns)],
              ['New contacts', formatNumber(s.totals.newContacts)],
            ]}
          />
        </Section>
        <Section title="New contacts by source">
          {sources.length === 0 ? <p className="text-sm text-ink-soft">No new contacts in this period.</p> : (
            <RuledFigures rows={sources.map(([k, v]) => [SOURCE_LABEL[k] ?? k.replace(/_/g, ' '), formatNumber(v)])} />
          )}
        </Section>
      </div>
      <Section title="By entry link">
        {s.entryLinks.length === 0 ? <p className="text-sm text-ink-soft">No entry links yet.</p> : (
          <Table>
            <THead><tr><Th>Link</Th><Th className="text-right">Clicks</Th><Th className="text-right">Chats</Th><Th className="text-right">Rate</Th><Th className="hidden text-right sm:table-cell">All time chats</Th></tr></THead>
            <TBody>
              {s.entryLinks.map((l) => (
                <Tr key={l.id}>
                  <Td className="run-in">{l.name}</Td>
                  <Td className="text-right tabular-nums">{formatNumber(l.clicks)}</Td>
                  <Td className="text-right tabular-nums">{formatNumber(l.conversationsStarted)}</Td>
                  <Td className="text-right tabular-nums">{formatPercent(l.conversionRate)}</Td>
                  <Td className="hidden text-right tabular-nums text-ink-soft sm:table-cell">{formatNumber(l.lifetimeConversations)}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        )}
      </Section>
    </div>
  );
}

export function TrackedLinks() {
  const [page, setPage] = useState(1);
  const summary = useQuery({ queryKey: ['growth', 'tracked', 'summary'], queryFn: () => apiFetch<LinkSummary>('/links/summary') });
  const list = useQuery({
    queryKey: ['growth', 'tracked', page],
    queryFn: () => apiFetch<Paginated<TrackedLink>>(`/links?page=${page}&pageSize=25`),
    placeholderData: keepPreviousData,
  });
  return (
    <div className="grid gap-8">
      <Section title="Click summary">
        {summary.isPending ? <Skeleton className="h-24 w-full max-w-xl" /> : summary.isError ? <ErrorState error={summary.error} onRetry={() => summary.refetch()} /> : (
          <RuledFigures className="max-w-xl" rows={[['Clicks', formatNumber(summary.data.totalClicks)], ['Unique visitors', formatNumber(summary.data.uniqueClicks)], ['Filtered as bots', formatNumber(summary.data.botClicks)]]} />
        )}
      </Section>
      <Section title="Tracked links">
        <p className="max-w-[65ch] text-sm text-ink-soft">Campaigns and automations shorten every URL they send so clicks and orders can be attributed to the message.</p>
        {list.isPending ? <SkeletonRows /> : list.isError ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : list.data.items.length === 0 ? (
          <EmptyState title="No tracked links yet" body="Send a campaign with a link in the message or a URL button; its clicks show here." />
        ) : (
          <div>
            <Table>
              <THead><tr><Th>Destination</Th><Th className="text-right">Clicks</Th><Th className="hidden text-right sm:table-cell">Last click</Th><Th className="hidden text-right md:table-cell">Created</Th></tr></THead>
              <TBody>
                {list.data.items.map((l) => (
                  <Tr key={l.id}>
                    <Td className="max-w-md">
                      <p className="truncate">{l.targetUrl}</p>
                      <span className="inline-flex items-center gap-1 text-2xs tabular-nums text-ink-soft">
                        {l.shortUrl}
                        <Button variant="ghost" size="icon" className="size-6" aria-label={`Copy ${l.shortUrl}`} onClick={() => copyText(l.shortUrl, 'Link copied')}><Copy className="!size-3" /></Button>
                      </span>
                    </Td>
                    <Td className="text-right tabular-nums">{formatNumber(l.clickCount)}</Td>
                    <Td className="hidden text-right tabular-nums text-ink-soft sm:table-cell">{l.lastClickedAt ? formatRelative(l.lastClickedAt) : 'None'}</Td>
                    <Td className="hidden whitespace-nowrap text-right tabular-nums text-ink-soft md:table-cell">{formatDateTime(l.createdAt)}</Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
            <Pagination page={page} pageSize={25} total={list.data.total} onPage={setPage} />
          </div>
        )}
      </Section>
    </div>
  );
}
