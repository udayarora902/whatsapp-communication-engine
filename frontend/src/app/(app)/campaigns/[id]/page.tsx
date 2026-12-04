import { Suspense } from 'react';
import { SkeletonRows } from '@/components/ui/states';
import { CampaignDetailPage } from '@/features/campaigns/detail/campaign-detail-page';

export const metadata = { title: 'Campaign' };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Suspense fallback={<SkeletonRows rows={8} />}>
      <CampaignDetailPage id={id} />
    </Suspense>
  );
}
