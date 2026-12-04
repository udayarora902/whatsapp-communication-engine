import { Suspense } from 'react';
import { SkeletonRows } from '@/components/ui/states';
import { AutomationsPage } from '@/features/automations/list/automations-page';

export const metadata = { title: 'Automations' };

export default function Page() {
  return (
    <Suspense fallback={<SkeletonRows rows={6} />}>
      <AutomationsPage />
    </Suspense>
  );
}
