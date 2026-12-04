import { Suspense } from 'react';
import { SkeletonRows } from '@/components/ui/states';
import { SegmentsPage } from '@/features/contacts/segments/segments-page';

export const metadata = { title: 'Segments' };

export default function Page() {
  return (
    <Suspense fallback={<SkeletonRows rows={6} />}>
      <SegmentsPage />
    </Suspense>
  );
}
