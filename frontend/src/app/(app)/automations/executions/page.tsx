import { Suspense } from 'react';
import { SkeletonRows } from '@/components/ui/states';
import { ExecutionsPage } from '@/features/automations/executions/executions-page';

export const metadata = { title: 'Automation runs' };

export default function Page() {
  return (
    <Suspense fallback={<SkeletonRows rows={6} />}>
      <ExecutionsPage />
    </Suspense>
  );
}
