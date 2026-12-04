'use client';

import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '@/components/ui/page-header';
import { ErrorState, Skeleton } from '@/components/ui/states';
import { Invoices, TaxDetails } from '@/features/settings/billing/invoices-tax';
import { PlansTable } from '@/features/settings/billing/plans';
import { PaymentAlert, SubscriptionSummary, UsageMeters } from '@/features/settings/billing/subscription';
import { BILLING_KEYS, type SubscriptionView } from '@/features/settings/billing/types';
import { Gate, SettingsBody } from '@/features/settings/shared/section';
import { apiFetch } from '@/lib/api/client';
import { useAuth } from '@/lib/auth/auth-context';

function Billing() {
  const sub = useQuery({ queryKey: BILLING_KEYS.subscription, queryFn: () => apiFetch<SubscriptionView>('/billing/subscription') });
  if (sub.isPending)
    return (
      <SettingsBody>
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-32 w-full" />
      </SettingsBody>
    );
  if (sub.isError) return <ErrorState error={sub.error} onRetry={() => sub.refetch()} />;
  return (
    <SettingsBody>
      <PaymentAlert sub={sub.data} />
      <SubscriptionSummary sub={sub.data} />
      <UsageMeters sub={sub.data} />
      <PlansTable sub={sub.data} />
      <Invoices />
      <TaxDetails />
    </SettingsBody>
  );
}

export default function BillingSettingsPage() {
  const { can } = useAuth();
  return (
    <>
      <PageHeader
        title="Billing"
        description={can('billing:manage') ? 'Plan, usage, invoices and tax details for this workspace.' : 'Plan, usage and invoices. Ask an owner to change the plan.'}
      />
      <Gate all={['billing:read']}>
        <Billing />
      </Gate>
    </>
  );
}
