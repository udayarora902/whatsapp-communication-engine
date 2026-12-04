'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { StatusBadge } from '@/components/ui/badge';
import { BoxedListing } from '@/components/ui/boxed-listing';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/dialog';
import { apiFetch, describeError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { formatNumber } from '@/lib/utils';
import { Facts, FormError, Section } from '../shared/section';
import { daysUntil, isUnlimited, LIMIT_LABELS, METER_LABELS, type SubscriptionView } from './types';

export function dateOnly(iso: string | null | undefined): string {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium' }).format(d) : '';
}

// Payment problems are the one thing on this page that needs a person now.
export function PaymentAlert({ sub }: { sub: SubscriptionView }) {
  if (sub.status === 'PAST_DUE')
    return (
      <BoxedListing heading="Payment overdue">
        The last payment for the {sub.plan.name} plan did not go through. Pay the open invoice below to keep sending; the
        workspace is limited if it stays unpaid.
      </BoxedListing>
    );
  if (sub.status === 'EXPIRED')
    return (
      <BoxedListing heading="Subscription expired">
        Campaigns and automations are paused. Choose a plan below or resume the subscription to continue.
      </BoxedListing>
    );
  return null;
}

export function SubscriptionSummary({ sub }: { sub: SubscriptionView }) {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const [confirmCancel, setConfirmCancel] = useState(false);
  const onDone = (message: string) => {
    toast.success(message);
    setConfirmCancel(false);
    void queryClient.invalidateQueries({ queryKey: ['settings', 'billing'] });
  };
  const cancel = useMutation({
    mutationFn: () => apiFetch('/billing/subscription/cancel', { method: 'POST', json: { atPeriodEnd: true } }),
    onSuccess: () => onDone('Subscription will end at the close of this period'),
  });
  const resume = useMutation({
    mutationFn: () => apiFetch('/billing/subscription/resume', { method: 'POST' }),
    onSuccess: () => onDone('Subscription resumed'),
  });
  const trialDays = sub.status === 'TRIALING' ? daysUntil(sub.trialEndsAt) : null;
  const manage = can('billing:manage');
  const canResume = sub.cancelAtPeriodEnd || sub.status === 'CANCELLED' || sub.status === 'EXPIRED';
  const canCancel = !canResume && (sub.status === 'ACTIVE' || sub.status === 'TRIALING' || sub.status === 'PAST_DUE');

  return (
    <Section id="plan" title="Current plan">
      <div className="flex flex-wrap items-baseline gap-3">
        <span data-testid="current-plan" className="run-in text-2xl">{sub.plan.name}</span>
        <StatusBadge status={sub.status} />
        {trialDays !== null ? (
          <span data-testid="trial-days" className="text-sm font-medium text-ink">
            {trialDays > 0 ? `${trialDays} day${trialDays === 1 ? '' : 's'} left in your trial` : trialDays === 0 ? 'Trial ends today' : 'Trial ended'}
          </span>
        ) : null}
      </div>
      <Facts
        items={[
          ['Billing', sub.billingInterval === 'ANNUAL' ? 'Yearly' : 'Monthly'],
          [sub.status === 'TRIALING' ? 'Trial ends' : sub.cancelAtPeriodEnd ? 'Ends on' : 'Renews on', dateOnly(sub.status === 'TRIALING' ? sub.trialEndsAt : sub.currentPeriodEnd)],
          ...(sub.pendingChange
            ? ([['Scheduled change', `Moves to ${sub.pendingChange.planKey} (${sub.pendingChange.billingInterval.toLowerCase()}) on ${dateOnly(sub.currentPeriodEnd)}`]] as Array<[string, string]>)
            : []),
        ]}
      />
      {sub.cancelAtPeriodEnd ? (
        <p className="text-sm text-ink-soft">Cancelled: access continues until {dateOnly(sub.currentPeriodEnd)}, then the workspace stops sending.</p>
      ) : null}
      {manage ? (
        <div className="flex flex-wrap gap-2">
          {canResume ? <Button variant="primary" loading={resume.isPending} onClick={() => resume.mutate()}>Resume subscription</Button> : null}
          {canCancel ? <Button variant="danger" onClick={() => setConfirmCancel(true)}>Cancel subscription</Button> : null}
        </div>
      ) : null}
      <FormError message={resume.error ? describeError(resume.error) : null} />
      <ConfirmDialog
        open={confirmCancel}
        onOpenChange={setConfirmCancel}
        title="Cancel the subscription?"
        body={
          <>
            Nothing changes until {dateOnly(sub.status === 'TRIALING' ? sub.trialEndsAt : sub.currentPeriodEnd)}. After that campaigns,
            automations and AI agents stop. You can resume any time before then.
            {cancel.error ? <span role="alert" className="mt-2 block font-medium text-critical">{describeError(cancel.error)}</span> : null}
          </>
        }
        confirmLabel="Cancel at period end"
        pending={cancel.isPending}
        onConfirm={() => cancel.mutate()}
      />
    </Section>
  );
}

function Meter({ label, total, limit }: { label: string; total: number; limit: number | null }) {
  const unlimited = isUnlimited(limit);
  const pct = unlimited || !limit ? 0 : Math.min(100, (total / limit) * 100);
  const tone = pct >= 100 ? 'bg-critical' : pct >= 80 ? 'bg-warning' : 'bg-spot';
  return (
    <div className="grid gap-1" data-testid="usage-meter">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="font-medium">{label}</span>
        <span className="tabular-nums text-ink-soft">
          {formatNumber(total)} {unlimited ? 'used, no limit' : `of ${formatNumber(limit)}`}
        </span>
      </div>
      {unlimited ? null : (
        <div
          role="meter"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={limit ?? 0}
          aria-valuenow={total}
          className="h-2 overflow-hidden rounded-full bg-paper-sunk"
        >
          <div className={`h-full ${tone}`} style={{ width: `${pct}%` }} />
        </div>
      )}
    </div>
  );
}

export function UsageMeters({ sub }: { sub: SubscriptionView }) {
  const meters = sub.usage?.meters ?? {};
  const limited = Object.entries(meters).filter(([, m]) => m.limit !== null);
  const informational = Object.entries(meters).filter(([, m]) => m.limit === null && m.total > 0);
  const period = sub.usage?.period ?? '';
  return (
    <Section id="usage" title="Usage this month" description={`Calendar month ${period} in UTC. Counts reset on the first of the month.`}>
      <div className="grid gap-4 md:grid-cols-2">
        {limited.map(([key, m]) => (
          <Meter key={key} label={METER_LABELS[key] ?? key} total={m.total} limit={m.limit} />
        ))}
      </div>
      {informational.length ? (
        <p className="text-sm text-ink-soft">
          Also counted: {informational.map(([key, m]) => `${METER_LABELS[key] ?? key} ${formatNumber(m.total)}`).join(', ')}.
        </p>
      ) : null}
      <div className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-4">
        {Object.entries(sub.limits ?? {}).filter(([k]) => !k.endsWith('PerMonth')).map(([k, v]) => (
          <span key={k}>
            <span className="label-caps mr-1.5">{LIMIT_LABELS[k] ?? k}</span>
            <span className="tabular-nums">{isUnlimited(v) ? 'unlimited' : formatNumber(v)}</span>
          </span>
        ))}
      </div>
    </Section>
  );
}
