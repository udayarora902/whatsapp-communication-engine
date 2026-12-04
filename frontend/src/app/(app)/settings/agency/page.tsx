'use client';

import { PageHeader } from '@/components/ui/page-header';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/states';
import { AgencyBillingTable } from '@/features/settings/agency/billing';
import { AgencyClients } from '@/features/settings/agency/clients';
import { Gate, SettingsBody } from '@/features/settings/shared/section';
import { useOrganization } from '@/features/settings/shared/use-organization';

function Agency() {
  const org = useOrganization();
  if (org.isPending) return <SettingsBody><Skeleton className="h-32 w-full" /></SettingsBody>;
  if (org.isError) return <ErrorState error={org.error} onRetry={() => org.refetch()} />;
  if (org.data.kind !== 'AGENCY')
    return <EmptyState title="This is not an agency workspace" body="Agency tools appear in workspaces set up as agencies. Contact WhatsApp Communication Engine support to convert this one." />;
  return (
    <SettingsBody>
      <AgencyClients />
      <AgencyBillingTable />
    </SettingsBody>
  );
}

export default function AgencySettingsPage() {
  return (
    <>
      <PageHeader title="Agency" description="Run client brands from one place, with consolidated billing." />
      <Gate all={['agency:manage']}>
        <Agency />
      </Gate>
    </>
  );
}
