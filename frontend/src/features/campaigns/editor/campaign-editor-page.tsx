'use client';

import Link from 'next/link';
import { buttonVariants } from '@/components/ui/button';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/states';
import { useAuth } from '@/lib/auth/auth-context';
import { Forbidden } from '@/features/contacts/shared';
import { useCampaign } from '../api';
import { EDITABLE } from '../types';
import { CampaignForm } from './campaign-form';

export function CampaignEditorPage({ id }: { id?: string }) {
  const { can } = useAuth();
  const campaign = useCampaign(id);
  if (!can('campaigns:write')) return <Forbidden what="campaign editing" />;
  if (!id) return <CampaignForm />;
  if (campaign.isPending) {
    return (
      <div className="grid gap-3 p-6">
        <Skeleton className="h-7 w-72" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }
  if (campaign.isError) return <ErrorState error={campaign.error} onRetry={() => campaign.refetch()} />;
  if (!EDITABLE.includes(campaign.data.status)) {
    return (
      <EmptyState
        title="This campaign can no longer be edited"
        body="Campaigns lock once they start sending. Open it to follow the results, or create a retarget campaign from it."
        action={
          <Link href={`/campaigns/${id}`} className={buttonVariants({ variant: 'primary' })}>
            Open campaign
          </Link>
        }
      />
    );
  }
  return <CampaignForm key={campaign.data.id} campaign={campaign.data} />;
}
