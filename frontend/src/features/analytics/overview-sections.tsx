'use client';

import { ErrorState, Skeleton } from '@/components/ui/states';
import { RuledFigures, Section } from '@/features/channels/shared';
import { formatMoneyMinor, formatNumber, formatPercent } from '@/lib/utils';
import { useFunnel, useOverview, useTimeseries } from './api';
import { LineChart } from './line-chart';
import type { AnalyticsRange } from './use-range';

function duration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return 'No data';
  if (seconds < 60) return `${seconds} s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  return `${(seconds / 3600).toFixed(1)} h`;
}

export function KeyFigures({ range }: { range: AnalyticsRange }) {
  const o = useOverview(range);
  if (o.isPending) return <Skeleton className="h-56 w-full" />;
  if (o.isError) return <ErrorState error={o.error} onRetry={() => o.refetch()} />;
  const d = o.data;
  return (
    <div className={`grid gap-x-10 gap-y-6 md:grid-cols-2 ${o.isPlaceholderData ? 'opacity-60' : ''}`}>
      <Section title="Messages and revenue">
        <RuledFigures
          rows={[
            ['Revenue attributed to campaigns', formatMoneyMinor(d.campaigns.attributedRevenueMinor)],
            ['Messages sent', formatNumber(d.messages.outbound)],
            ['Delivered', formatPercent(d.messages.deliveryRate)],
            ['Read', formatPercent(d.messages.readRate)],
            ['Failed', formatPercent(d.messages.failedRate)],
            ['Customer messages received', formatNumber(d.messages.inbound)],
          ]}
        />
      </Section>
      <Section title="Customers and support">
        <RuledFigures
          rows={[
            ['New contacts', formatNumber(d.contacts.new)],
            ['Active contacts', formatNumber(d.contacts.active)],
            ['Opted out', formatNumber(d.contacts.optedOut)],
            ['Conversations', formatNumber(d.conversations.total)],
            ['Median first response', duration(d.conversations.medianFirstResponseSeconds)],
            ['Median resolution', duration(d.conversations.medianResolutionSeconds)],
          ]}
        />
      </Section>
    </div>
  );
}

export function MessagesChart({ range }: { range: AnalyticsRange }) {
  const t = useTimeseries(range);
  return (
    <Section title="Messages per day">
      {t.isPending ? <Skeleton className="h-60 w-full" /> : t.isError ? <ErrorState error={t.error} onRetry={() => t.refetch()} /> : (
        <LineChart
          title="Messages per day, sent and received"
          labels={t.data.buckets.map((b) => b.bucket.slice(0, 10))}
          series={[
            { key: 'outbound', label: 'Sent', color: 'var(--color-series-1)', values: t.data.buckets.map((b) => b.outbound) },
            { key: 'inbound', label: 'Received', color: 'var(--color-series-2)', values: t.data.buckets.map((b) => b.inbound) },
          ]}
        />
      )}
    </Section>
  );
}

// One hue for every step: the funnel shows magnitude, not identity. Each step states its count
// and its share of the step before it.
export function CampaignFunnel({ range }: { range: AnalyticsRange }) {
  const f = useFunnel(range);
  return (
    <Section title="Campaign funnel">
      {f.isPending ? <Skeleton className="h-40 w-full" /> : f.isError ? <ErrorState error={f.error} onRetry={() => f.refetch()} /> : (() => {
        const steps: Array<[string, number]> = [['Sent', f.data.sent], ['Delivered', f.data.delivered], ['Read', f.data.read], ['Clicked', f.data.clicked], ['Converted', f.data.converted]];
        const top = Math.max(1, f.data.sent);
        if (f.data.sent === 0) return <p className="text-sm text-ink-soft">No campaign messages were sent in this period.</p>;
        return (
          <ol className="grid gap-1.5" aria-label="Campaign funnel">
            {steps.map(([label, value], i) => {
              const prev = i === 0 ? null : steps[i - 1]?.[1] ?? 0;
              return (
                <li key={label} className="grid grid-cols-[5.5rem_1fr_auto] items-center gap-3 text-sm">
                  <span className="text-ink-soft">{label}</span>
                  <span className="h-3 rounded-r-sm bg-paper-sunk" aria-hidden>
                    <span className="block h-full rounded-r-sm bg-series-1" style={{ width: `${Math.max(value > 0 ? 0.5 : 0, (value / top) * 100)}%` }} />
                  </span>
                  <span className="w-36 text-right tabular-nums">
                    <span className="font-semibold">{formatNumber(value)}</span>
                    {prev !== null ? <span className="ml-1.5 text-ink-muted">{formatPercent(prev > 0 ? value / prev : 0)}</span> : null}
                  </span>
                </li>
              );
            })}
            <li className="pt-1 text-sm text-ink-soft">Attributed revenue <span className="font-semibold tabular-nums text-ink">{formatMoneyMinor(f.data.attributedRevenueMinor)}</span></li>
          </ol>
        );
      })()}
    </Section>
  );
}

export function AiAndAutomation({ range }: { range: AnalyticsRange }) {
  const o = useOverview(range);
  if (o.isPending) return <Skeleton className="h-40 w-full" />;
  if (o.isError) return null;
  const { ai, automations } = o.data;
  return (
    <div className="grid gap-x-10 gap-y-6 md:grid-cols-2">
      <Section title="AI agents">
        <RuledFigures
          rows={[
            ['Conversations handled', formatNumber(ai.runs)],
            ['Resolved without a person', formatPercent(ai.resolutionRate)],
            ['Handed to a person', formatNumber(ai.escalated)],
            ['Failed', formatNumber(ai.failed)],
            ['Tokens used', formatNumber(ai.tokens, { compact: true })],
            ['Model cost', `USD ${(Number(ai.costMicros) / 1_000_000).toFixed(2)}`],
          ]}
        />
      </Section>
      <Section title="Automations">
        <RuledFigures
          rows={[
            ['Runs', formatNumber(automations.executions)],
            ['Completed', formatNumber(automations.completed)],
            ['Failed', formatNumber(automations.failed)],
            ...automations.byWorkflow.slice(0, 5).map((w): [string, string] => [w.name, `${formatNumber(w.executions)} runs`]),
          ]}
        />
      </Section>
    </div>
  );
}
