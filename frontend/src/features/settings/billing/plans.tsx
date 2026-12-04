'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { ErrorState, SkeletonRows } from '@/components/ui/states';
import { Table, TBody, Td, Th, THead, Tr } from '@/components/ui/table';
import { apiFetch, describeError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';
import { formatMoneyMinor, formatNumber } from '@/lib/utils';
import { FormError, Section } from '../shared/section';
import { dateOnly } from './subscription';
import { BILLING_KEYS, isUnlimited, type PlanView, type SubscriptionView } from './types';

type Interval = 'MONTHLY' | 'ANNUAL';

function price(plan: PlanView, interval: Interval): string {
  const minor = interval === 'ANNUAL' ? plan.priceAnnualMinor : plan.priceMonthlyMinor;
  if (minor === 0) return plan.key === 'enterprise' ? 'Custom' : 'Free';
  return `${formatMoneyMinor(minor, plan.currency)} / ${interval === 'ANNUAL' ? 'year' : 'month'}`;
}

const limit = (n: number | undefined) => (isUnlimited(n) ? 'Unlimited' : formatNumber(n));

export function PlansTable({ sub }: { sub: SubscriptionView }) {
  const { can } = useAuth();
  const queryClient = useQueryClient();
  const [interval, setBillingInterval] = useState<Interval>(sub.billingInterval);
  const [target, setTarget] = useState<PlanView | null>(null);
  const plans = useQuery({ queryKey: BILLING_KEYS.plans, queryFn: () => apiFetch<PlanView[]>('/billing/plans'), staleTime: 300_000 });
  const change = useMutation({
    mutationFn: (p: PlanView) =>
      apiFetch<{ applied: 'immediate' | 'scheduled' }>('/billing/subscription/change', { method: 'POST', json: { planKey: p.key, billingInterval: interval } }),
    onSuccess: (res, p) => {
      toast.success(res.applied === 'scheduled' ? `${p.name} starts when this period ends` : `You are now on ${p.name}`);
      setTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['settings', 'billing'] });
    },
  });
  const list = plans.data ?? [];
  const currentRank = list.findIndex((p) => p.key === sub.plan.key);
  const rank = (p: PlanView) => list.findIndex((x) => x.key === p.key);
  // Mirrors the API: downgrades of a paid period wait for the period end; everything else is now.
  const scheduled = (p: PlanView) => rank(p) < currentRank && (sub.status === 'ACTIVE' || sub.status === 'PAST_DUE');
  const endDate = dateOnly(sub.currentPeriodEnd) || 'the end of this period';

  return (
    <Section
      id="plans"
      title="Plans"
      description="Upgrades start immediately with a prorated charge. Downgrades take effect at the end of the current period, so you keep what you paid for."
      actions={
        <div role="group" aria-label="Billing interval" className="inline-flex rounded-control border border-rule-strong p-0.5">
          {(['MONTHLY', 'ANNUAL'] as const).map((i) => (
            <button
              key={i}
              type="button"
              aria-pressed={interval === i}
              onClick={() => setBillingInterval(i)}
              className={`h-7 rounded-[0.25rem] px-2.5 text-sm ${interval === i ? 'bg-spot text-spot-ink' : 'text-ink-soft hover:text-ink'}`}
            >
              {i === 'MONTHLY' ? 'Monthly' : 'Yearly'}
            </button>
          ))}
        </div>
      }
    >
      {plans.isPending ? (
        <SkeletonRows rows={4} />
      ) : plans.isError ? (
        <ErrorState error={plans.error} onRetry={() => plans.refetch()} />
      ) : (
        <Table aria-label="Plans">
          <THead>
            <tr>
              <Th>Plan</Th>
              <Th>Price</Th>
              <Th className="hidden text-right md:table-cell">Messages a month</Th>
              <Th className="hidden text-right md:table-cell">Contacts</Th>
              <Th className="hidden text-right lg:table-cell">Team</Th>
              <Th className="w-36"><span className="sr-only">Actions</span></Th>
            </tr>
          </THead>
          <TBody>
            {list.map((p) => {
              const current = p.key === sub.plan.key && interval === sub.billingInterval;
              return (
                <Tr key={p.id} className={current ? 'bg-spot-tint/40' : undefined}>
                  <Td><span className="run-in">{p.name}</span> {current ? <Badge tone="spot">current</Badge> : null}</Td>
                  <Td className="tabular-nums">{price(p, interval)}</Td>
                  <Td className="hidden text-right tabular-nums md:table-cell">{limit(p.limits.messagesPerMonth)}</Td>
                  <Td className="hidden text-right tabular-nums md:table-cell">{limit(p.limits.contacts)}</Td>
                  <Td className="hidden text-right tabular-nums lg:table-cell">{limit(p.limits.members)}</Td>
                  <Td className="text-right">
                    {!current && can('billing:manage') ? (
                      <Button size="sm" variant={rank(p) > currentRank ? 'primary' : 'secondary'} onClick={() => setTarget(p)}>
                        {rank(p) > currentRank ? 'Upgrade' : rank(p) < currentRank ? 'Downgrade' : 'Switch'}
                      </Button>
                    ) : null}
                  </Td>
                </Tr>
              );
            })}
          </TBody>
        </Table>
      )}
      <Dialog
        open={!!target}
        onOpenChange={(o) => {
          if (!o) {
            setTarget(null);
            change.reset();
          }
        }}
        title={target ? `Move to ${target.name}?` : 'Change plan'}
        description={
          target && scheduled(target)
            ? `You stay on ${sub.plan.name} until ${endDate}. ${target.name} starts then, at ${price(target, interval)}. Usage above the new limits is blocked from that date.`
            : `${target?.name ?? ''} starts now at ${target ? price(target, interval) : ''}. Any unused part of the current period is credited on the invoice.`
        }
        footer={
          <>
            <Button onClick={() => setTarget(null)}>Cancel</Button>
            <Button variant="primary" loading={change.isPending} onClick={() => target && change.mutate(target)}>
              {target && scheduled(target) ? 'Schedule change' : 'Change plan now'}
            </Button>
          </>
        }
      >
        <FormError message={change.error ? describeError(change.error) : null} />
      </Dialog>
    </Section>
  );
}
