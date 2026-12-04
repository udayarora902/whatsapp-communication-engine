import { formatMoneyMinor, formatNumber, formatPercent } from '@/lib/utils';
import { revenueMinor, type CampaignStats } from '../types';

// The funnel is drawn as ruled rows with a bar scaled to sent, the way a results column in a
// newspaper is set: label, bar, figure, rate from the previous stage.
export function StatsFunnel({ stats, total }: { stats: CampaignStats; total: number }) {
  const sent = stats.sent ?? 0;
  const stages: Array<[string, number, number | null]> = [
    ['Sent', sent, null],
    ['Delivered', stats.delivered ?? 0, stats.deliveryRate ?? null],
    ['Read', stats.read ?? 0, stats.readRate ?? null],
    ['Clicked', stats.uniqueClicks ?? 0, stats.clickRate ?? null],
    ['Converted', stats.converted ?? 0, stats.conversionRate ?? null],
  ];
  const figures: Array<[string, string]> = [
    ['Audience', formatNumber(total)],
    ['Waiting to send', formatNumber((stats.pending ?? 0) + (stats.queued ?? 0))],
    ['Replied', `${formatNumber(stats.replied)} (${formatPercent(stats.replyRate)})`],
    ['Failed', formatNumber(stats.failed)],
    ['Skipped', formatNumber(stats.skipped)],
  ];
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <section aria-labelledby="funnel-head" className="grid gap-2">
        <h2 id="funnel-head" className="run-in border-b border-rule-strong pb-1.5 text-base uppercase tracking-wide">
          Funnel
        </h2>
        <ol className="divide-y divide-rule">
          {stages.map(([label, value, rate]) => (
            <li key={label} className="grid grid-cols-[5.5rem_minmax(0,1fr)_5rem_3.5rem] items-center gap-3 py-2 text-sm">
              <span className="text-ink-soft">{label}</span>
              <span className="h-2 overflow-hidden rounded-full bg-paper-sunk" aria-hidden>
                <span className="block h-full bg-spot transition-[width] duration-500 ease-out-quint" style={{ width: `${sent > 0 ? Math.min(100, (value / sent) * 100) : 0}%` }} />
              </span>
              <span className="text-right font-semibold tabular-nums" data-testid={`funnel-${label.toLowerCase()}`}>
                {formatNumber(value)}
              </span>
              <span className="text-right text-2xs tabular-nums text-ink-muted">{rate === null ? '' : formatPercent(rate)}</span>
            </li>
          ))}
        </ol>
      </section>
      <section aria-labelledby="results-head" className="grid content-start gap-2">
        <h2 id="results-head" className="run-in border-b border-rule-strong pb-1.5 text-base uppercase tracking-wide">
          Results
        </h2>
        <div className="flex items-baseline justify-between gap-3 py-1">
          <span className="text-sm text-ink-soft">Revenue attributed</span>
          <span className="text-2xl font-semibold tabular-nums">{formatMoneyMinor(revenueMinor(stats))}</span>
        </div>
        <dl className="divide-y divide-rule border-t border-rule">
          {figures.map(([label, value]) => (
            <div key={label} className="flex items-baseline justify-between gap-3 py-1.5 text-sm">
              <dt className="text-ink-soft">{label}</dt>
              <dd className="tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        {stats.updatedAt ? <p className="text-2xs text-ink-muted">Counts as of {new Date(stats.updatedAt).toLocaleTimeString('en-IN')}</p> : null}
      </section>
    </div>
  );
}
