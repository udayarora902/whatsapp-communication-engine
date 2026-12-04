'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { apiFetch, describeError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { formatDateTime, formatMoneyMinor, formatNumber, formatPercent } from '@/lib/utils';
import { campaignKeys } from '../api';
import { WINNER_METRICS } from '../editor/form-model';

interface VariantMetrics {
  assigned: number;
  sent: number;
  delivered: number;
  readRate: number;
  clickRate: number;
  replyRate: number;
  conversionRate: number;
  revenueMinor: number;
}

interface AbReport {
  enabled: boolean;
  config?: { winnerMetric: string; testAudiencePercent: number; decideAfterMinutes: number; autoSendWinner: boolean };
  decideAt: string | null;
  winnerSelectedAt: string | null;
  holdout?: { total: number; pending: number };
  variants: Array<{ key: string; name: string; weight: number; isWinner: boolean; metrics: VariantMetrics | null }>;
  significance: { metric: string; leader: string; runnerUp: string; pValue: number; significant: boolean } | null;
}

const METRIC_KEY: Record<string, keyof VariantMetrics> = { read_rate: 'readRate', click_rate: 'clickRate', reply_rate: 'replyRate', conversion_rate: 'conversionRate' };
const label = (metric: string) => WINNER_METRICS.find(([m]) => m === metric)?.[1].toLowerCase() ?? metric;

export function AbResults({ campaignId, live }: { campaignId: string; live: boolean }) {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const [pick, setPick] = useState<string | null>(null);
  const report = useQuery({
    queryKey: campaignKeys.ab(campaignId),
    queryFn: () => apiFetch<AbReport>(`/campaigns/${campaignId}/ab`),
    refetchInterval: live ? 8000 : false,
  });
  const choose = useMutation({
    mutationFn: (variantKey: string) => apiFetch(`/campaigns/${campaignId}/ab/winner`, { method: 'POST', json: { variantKey } }),
    onSuccess: (_, key) => {
      toast.success(`Variant ${key} chosen as the winner`);
      setPick(null);
      void queryClient.invalidateQueries({ queryKey: campaignKeys.all });
    },
    onError: (e) => toast.error(describeError(e)),
  });

  if (report.isPending) return <Skeleton className="h-40 w-full" />;
  if (report.isError || !report.data.enabled) return null;
  const r = report.data;
  const metric = r.config?.winnerMetric ?? 'click_rate';
  const key = METRIC_KEY[metric] ?? 'clickRate';
  const canPick = can('campaigns:execute') && !r.winnerSelectedAt && live;
  const sig = r.significance;

  return (
    <section aria-labelledby="ab-head" className="grid gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-rule-strong pb-1.5">
        <h2 id="ab-head" className="run-in text-base uppercase tracking-wide">
          A/B test
        </h2>
        <span className="text-2xs text-ink-muted">
          Winner by {label(metric)}
          {r.winnerSelectedAt ? `, chosen ${formatDateTime(r.winnerSelectedAt)}` : r.decideAt ? `, decided ${formatDateTime(r.decideAt)}` : ''}
        </span>
      </div>
      <Table className="min-w-[40rem]">
        <THead>
          <tr>
            <Th>Variant</Th>
            <Th className="text-right">Weight</Th>
            <Th className="text-right">Delivered</Th>
            <Th className="text-right">Read</Th>
            <Th className="text-right">Clicked</Th>
            <Th className="text-right">Replied</Th>
            <Th className="text-right">Revenue</Th>
            {canPick ? <Th className="w-28" /> : null}
          </tr>
        </THead>
        <TBody>
          {r.variants.map((v) => (
            <Tr key={v.key} className={v.isWinner ? 'bg-success-tint/50' : undefined}>
              <Td className="min-w-0">
                <span className="run-in mr-2">{v.key}</span>
                <span className="truncate">{v.name}</span> {v.isWinner ? <Badge tone="success">winner</Badge> : null}
              </Td>
              <Td className="text-right tabular-nums">{v.weight}%</Td>
              <Td className="text-right tabular-nums">{formatNumber(v.metrics?.delivered)}</Td>
              {(['readRate', 'clickRate', 'replyRate'] as const).map((m) => (
                <Td key={m} className={m === key ? 'text-right font-semibold tabular-nums' : 'text-right tabular-nums'}>
                  {formatPercent(v.metrics?.[m])}
                </Td>
              ))}
              <Td className="text-right tabular-nums">{formatMoneyMinor(v.metrics?.revenueMinor)}</Td>
              {canPick ? (
                <Td className="text-right">
                  <Button size="sm" onClick={() => setPick(v.key)}>
                    Pick {v.key}
                  </Button>
                </Td>
              ) : null}
            </Tr>
          ))}
        </TBody>
      </Table>
      {sig ? (
        <p className="text-sm text-ink-soft" role="note">
          {sig.significant
            ? `Variant ${sig.leader} leads ${sig.runnerUp} on ${label(sig.metric)}, and the gap is unlikely to be chance (p = ${sig.pValue.toFixed(3)}).`
            : `Variant ${sig.leader} leads ${sig.runnerUp} on ${label(sig.metric)}, but the gap could still be chance (p = ${sig.pValue.toFixed(3)}). Waiting for more deliveries helps.`}
        </p>
      ) : null}
      {r.holdout && r.holdout.pending > 0 ? (
        <p className="text-sm text-ink-soft">{formatNumber(r.holdout.pending)} contacts are waiting for the winner.</p>
      ) : null}
      <Dialog
        open={pick !== null}
        onOpenChange={(o) => !o && setPick(null)}
        title={`Send variant ${pick} to everyone else?`}
        description="The test ends now. Contacts held back for the winner get this variant."
        footer={
          <>
            <Button onClick={() => setPick(null)}>Keep testing</Button>
            <Button variant="primary" loading={choose.isPending} onClick={() => pick && choose.mutate(pick)}>
              Choose variant {pick}
            </Button>
          </>
        }
      />
    </section>
  );
}
