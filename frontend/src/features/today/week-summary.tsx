'use client';

import { useQuery } from '@tanstack/react-query';
import { ErrorState, Skeleton } from '@/components/ui/states';
import { apiFetch } from '@/lib/api/client';
import { formatMoneyMinor, formatNumber, formatPercent } from '@/lib/utils';

interface Overview {
  contacts: { total: number; new: number; active: number };
  conversations: { total: number; open: number; medianFirstResponseSeconds: number | null };
  messages: { inbound: number; outbound: number; deliveryRate: number; readRate: number };
  campaigns: { count: number; sent: number; replyRate: number; uniqueClicks?: number; attributedRevenueMinor?: number; attributedRevenue?: number };
}

function minutes(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined) return 'no replies yet';
  return seconds < 60 ? `${seconds} s` : `${Math.round(seconds / 60)} min`;
}

// A ruled two column summary: label on the left, figure right aligned in tabular numerals.
export function WeekSummary() {
  const overview = useQuery({
    queryKey: ['analytics', 'overview', 'week'],
    queryFn: () => {
      const from = new Date(Date.now() - 7 * 86_400_000).toISOString();
      return apiFetch<Overview>(`/analytics/overview?from=${encodeURIComponent(from)}`);
    },
  });

  if (overview.isPending) return <Skeleton className="h-56 w-full" />;
  if (overview.isError) return <ErrorState error={overview.error} onRetry={() => overview.refetch()} />;
  const o = overview.data;
  const revenue = o.campaigns.attributedRevenueMinor ?? Math.round((o.campaigns.attributedRevenue ?? 0) * 100);
  const rows: Array<[string, string]> = [
    ['Revenue attributed to campaigns', formatMoneyMinor(revenue)],
    ['Messages sent', formatNumber(o.messages.outbound)],
    ['Delivered', formatPercent(o.messages.deliveryRate)],
    ['Read', formatPercent(o.messages.readRate)],
    ['Campaign replies', formatPercent(o.campaigns.replyRate)],
    ['Customer messages received', formatNumber(o.messages.inbound)],
    ['Median first response', minutes(o.conversations.medianFirstResponseSeconds)],
    ['New contacts', formatNumber(o.contacts.new)],
  ];
  return (
    <dl className="divide-y divide-rule border-y border-rule-strong">
      {rows.map(([label, value]) => (
        <div key={label} className="flex items-baseline justify-between gap-4 py-2">
          <dt className="text-sm text-ink-soft">{label}</dt>
          <dd className="text-base font-semibold tabular-nums text-ink">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
