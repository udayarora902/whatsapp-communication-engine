import { Suspense } from 'react';
import { SkeletonRows } from '@/components/ui/states';
import { CampaignsPage } from '@/features/campaigns/list/campaigns-page';

export const metadata = { title: 'Campaigns' };

export default function Page() {
  return (
    <Suspense fallback={<SkeletonRows rows={8} />}>
      <CampaignsPage />
    </Suspense>
  );
}
